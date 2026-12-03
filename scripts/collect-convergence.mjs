import { execFile } from 'node:child_process';
import { realpathSync } from 'node:fs';
import { mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { promisify } from 'node:util';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const exec = promisify(execFile);
const repo = 'dotnet/aspnetcore';
const day = 86_400_000;
const week = 7 * day;
const ages = [7, 14, 28];
const targets = ['main', 'other'];
const pageInfo = 'pageInfo { hasNextPage endCursor }';
const connections = {
  commits: 'nodes { commit { message } }',
  reviews: 'nodes { id author { __typename login } submittedAt commit { oid } }',
  reviewThreads: 'nodes { isResolved isOutdated comments(first: 1) { nodes { pullRequestReview { id } } } }',
  timelineItems: `nodes {
    __typename
    ... on ClosedEvent { createdAt }
    ... on ReopenedEvent { createdAt }
    ... on MergedEvent { createdAt }
  }`
};
const lifecycleTypes = ', itemTypes: [CLOSED_EVENT, REOPENED_EVENT, MERGED_EVENT]';

async function graphql(query, variables) {
  const args = ['api', '--hostname', 'github.com', 'graphql', '-f', `query=${query}`];
  for (const [key, value] of Object.entries(variables)) {
    if (value !== null) args.push(typeof value === 'number' ? '-F' : '-f', `${key}=${value}`);
  }
  const { stdout } = await exec('gh', args, { maxBuffer: 8 * 1024 * 1024 });
  const response = JSON.parse(stdout);
  if (response.errors?.length || !response.data) throw new Error('GitHub returned incomplete GraphQL data');
  return response.data;
}

function isBot(actor, ...logins) {
  return actor?.__typename === 'Bot' &&
    logins.includes(actor.login.toLowerCase().replace(/\[bot\]$/, ''));
}

function hasCopilotTrailer(message) {
  const footer = message.trimEnd().split(/\r?\n\r?\n/).at(-1).split(/\r?\n/);
  return footer.every(line => /^[\w-]+:\s|^[ \t]/.test(line)) &&
    footer.some(line => /^co-authored-by:\s*(?:github )?copilot(?: app)?\s+<[^<>\s]+>$/i.test(line.trim()));
}

function distribution(values, divisor = day / 24) {
  if (!values.length) return { n: 0, median: null, p75: null };
  values.sort((a, b) => a - b);
  const mid = Math.floor(values.length / 2);
  const round = value => Math.round(10 * value / divisor) / 10;
  return {
    n: values.length,
    median: round(values[mid] / 2 + values[Math.floor((values.length - 1) / 2)] / 2),
    p75: round(values[Math.ceil(values.length * 0.75) - 1])
  };
}

function nativeReviews(pr, until) {
  return pr.reviews.filter(r =>
    isBot(r.author, 'copilot-pull-request-reviewer') && r.submittedAt && Date.parse(r.submittedAt) <= until)
    .sort((a, b) => Date.parse(a.submittedAt) - Date.parse(b.submittedAt));
}

export function summarizeMerges(prs) {
  const all = [], bot = [], trailer = [], reviewed = [], unreviewed = [], reviewToMerge = [];
  let reviewSubmissions = 0, reviewedCommits = 0, reviewsWithSha = 0;
  let visibleThreads = 0, resolvedThreads = 0, outdatedThreads = 0;
  for (const pr of prs) {
    const merged = Date.parse(pr.mergedAt);
    const duration = merged - Date.parse(pr.createdAt);
    all.push(duration);
    if (isBot(pr.author, 'copilot', 'copilot-swe-agent')) bot.push(duration);
    if (pr.commits.some(({ commit }) => hasCopilotTrailer(commit.message))) trailer.push(duration);

    const reviews = nativeReviews(pr, merged);
    (reviews.length ? reviewed : unreviewed).push(duration);
    if (!reviews.length) continue;
    reviewToMerge.push(merged - Date.parse(reviews[0].submittedAt));
    reviewSubmissions += reviews.length;
    const shas = reviews.map(r => r.commit?.oid).filter(Boolean);
    reviewsWithSha += shas.length;
    reviewedCommits += new Set(shas).size;

    const reviewIds = new Set(reviews.map(r => r.id));
    for (const thread of pr.reviewThreads) {
      if (!reviewIds.has(thread.comments.nodes[0]?.pullRequestReview?.id)) continue;
      visibleThreads++;
      if (thread.isResolved) resolvedThreads++;
      if (thread.isOutdated) outdatedThreads++;
    }
  }
  return {
    all: distribution(all),
    bot: distribution(bot),
    trailer: distribution(trailer),
    reviewed: distribution(reviewed),
    noObservedReview: distribution(unreviewed),
    reviewSubmissions,
    reviewsWithSha,
    reviewedCommits,
    firstReviewToMerge: distribution(reviewToMerge),
    visibleThreads,
    resolvedThreads,
    outdatedThreads
  };
}

export function outcomeAt(pr, cutoff) {
  if (pr.mergedAt && Date.parse(pr.mergedAt) <= cutoff) return 'merged';
  let state = 'open';
  for (const event of pr.timelineItems) {
    if (Date.parse(event.createdAt) > cutoff) break;
    if (event.__typename === 'ClosedEvent') state = 'closed';
    if (event.__typename === 'ReopenedEvent') state = 'open';
  }
  return state;
}

export function summarizeCreations(prs, end, collected) {
  const horizons = ages.map(days => {
    if (end + days * day > collected) return { days, counts: null };
    const counts = { merged: 0, closed: 0, open: 0 };
    for (const pr of prs) counts[outcomeAt(pr, Date.parse(pr.createdAt) + days * day)]++;
    return { days, counts };
  });
  const first = [], repeat = [], lastToMerge = [], lastToClose = [], distinct = [];
  let reviewsWithSha = 0, reviewSubmissions = 0;
  for (const pr of prs) {
    const created = Date.parse(pr.createdAt);
    const observedUntil = Math.min(collected, created + 28 * day);
    const state = outcomeAt(pr, observedUntil);
    const outcome = state === 'merged' ? Date.parse(pr.mergedAt) : state === 'closed'
      ? Date.parse(pr.timelineItems.findLast(event => event.__typename === 'ClosedEvent' && Date.parse(event.createdAt) <= observedUntil).createdAt)
      : null;
    const reviews = nativeReviews(pr, outcome ?? observedUntil);
    if (!reviews.length) continue;
    const firstAt = Date.parse(reviews[0].submittedAt);
    const lastAt = Date.parse(reviews.at(-1).submittedAt);
    first.push(firstAt - created);
    if (reviews.length > 1) repeat.push(lastAt - firstAt);
    if (state === 'merged') lastToMerge.push(outcome - lastAt);
    if (state === 'closed') lastToClose.push(outcome - lastAt);
    const shas = reviews.map(r => r.commit?.oid).filter(Boolean);
    if (shas.length) distinct.push(new Set(shas).size);
    reviewSubmissions += reviews.length;
    reviewsWithSha += shas.length;
  }
  return {
    opened: prs.length, horizons,
    firstReview: distribution(first),
    repeatReview: distribution(repeat),
    lastReviewToMerge: distribution(lastToMerge),
    lastReviewToClose: distribution(lastToClose),
    distinctReviewedCommits: distribution(distinct, 1),
    reviewsWithSha, reviewSubmissions
  };
}

async function paginate(fetchPage, page) {
  const nodes = [];
  do {
    page ??= await fetchPage(null);
    nodes.push(...page.nodes);
    if (!page.pageInfo.hasNextPage) return nodes;
    if (!page.pageInfo.endCursor) throw new Error('GitHub returned a page without a continuation cursor');
    page = await fetchPage(page.pageInfo.endCursor);
  } while (true);
}

function connection(name, after = '') {
  return `${name}(first: 50${after}${name === 'timelineItems' ? lifecycleTypes : ''}) { ${pageInfo} ${connections[name]} }`;
}

async function loadDetails(batch) {
  const fields = batch.map(({ pr, fields }, i) => {
    if (!Number.isSafeInteger(pr.number) || pr.number <= 0) throw new Error('Invalid PR number from GitHub');
    return `pr${i}: pullRequest(number: ${pr.number}) { ${fields.map(name => connection(name)).join('\n')} }`;
  });
  const { repository } = await graphql(`
    query { repository(owner: "dotnet", name: "aspnetcore") { ${fields.join('\n')} } }
  `, {});
  for (const [i, { pr, fields }] of batch.entries()) {
    for (const name of fields) {
      pr[name] = await paginate(async cursor => {
        const { repository } = await graphql(`
          query($number: Int!, $cursor: String!) {
            repository(owner: "dotnet", name: "aspnetcore") {
              pullRequest(number: $number) { ${connection(name, ', after: $cursor')} }
            }
          }`, { number: pr.number, cursor });
        return repository.pullRequest[name];
      }, repository[`pr${i}`][name]);
    }
    pr.timelineItems?.sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt));
  }
}

function monday(date) {
  if (/^\d{4}-\d{2}-\d{2}$/.test(date)) {
    const parsed = new Date(`${date}T00:00:00Z`);
    if (parsed.getUTCDay() === 1 && parsed.toISOString().slice(0, 10) === date) return +parsed;
  }
  throw new Error('Start and exclusive end must be UTC Monday dates (YYYY-MM-DD)');
}

const dateOnly = time => new Date(time).toISOString().slice(0, 10);

export function missingWeekRange(report, now = new Date()) {
  if (report.repo !== repo || !report.weeks?.length) throw new Error('Expected a seeded ASP.NET Core report');
  const start = report.weeks.at(-1).endExclusive;
  // Give GitHub search time to index merges near the week boundary.
  const cutoff = new Date(+now - day / 3);
  const midnight = Date.parse(`${dateOnly(cutoff)}T00:00:00Z`);
  const end = dateOnly(midnight - ((cutoff.getUTCDay() + 6) % 7) * day);
  return monday(start) < monday(end) ? [start, end] : null;
}

async function collect(start, end) {
  const since = monday(start), until = monday(end);
  if (since >= until) throw new Error('Start must precede the exclusive end');
  if (until > Date.now()) throw new Error('The exclusive end must be in the past');
  const { repository } = await graphql('query { repository(owner: "dotnet", name: "aspnetcore") { isPrivate } }', {});
  if (repository?.isPrivate !== false) throw new Error(`Not collecting from a non-public repository: ${repo}`);
  const cohorts = [];
  const details = new Map();
  for (let from = since; from < until; from += week) {
    const [merged, created] = await Promise.all(['merged', 'created'].map(kind => searchWeek(kind, from)));
    cohorts.push({ from, merged, created });
    for (const [prs, fields] of [[merged, ['commits', 'reviewThreads']], [created, ['timelineItems']]]) {
      for (const pr of prs) {
        if (!details.has(pr.number)) details.set(pr.number, { pr, fields: ['reviews'] });
        details.get(pr.number).fields.push(...fields);
      }
    }
  }
  const requests = [...details.values()];
  const batchSize = 10;
  for (let i = 0; i < requests.length; i += 4 * batchSize) {
    const batchStarts = [i, i + batchSize, i + 2 * batchSize, i + 3 * batchSize].filter(start => start < requests.length);
    await Promise.all(batchStarts.map(start => loadDetails(requests.slice(start, start + batchSize))));
  }
  const collected = Date.now();
  const forTarget = (prs, target) => prs.map(({ number }) => details.get(number).pr)
    .filter(pr => (pr.baseRefName === 'main') === (target === 'main'));
  const weeks = cohorts.map(({ from, merged, created }) => ({
    start: dateOnly(from), endExclusive: dateOnly(from + week),
    mergeCollectedAt: new Date(collected).toISOString(),
    creationCollectedAt: new Date(collected).toISOString(),
    targets: Object.fromEntries(targets.map(target => [target, {
      merges: summarizeMerges(forTarget(merged, target)),
      creations: summarizeCreations(forTarget(created, target), from + week, collected)
    }]))
  }));
  const report = { repo, weeks };
  validateReport(report, start, end);
  return report;
}

async function searchWeek(kind, from) {
  const start = dateOnly(from);
  const qualifier = `${kind}:${start}..${dateOnly(from + week - day)}`;
  const q = `repo:${repo} is:pr ${kind === 'merged' ? 'is:merged ' : ''}${qualifier}`;
  let expected;
  const prs = await paginate(async cursor => {
    const { search } = await graphql(`
      query($q: String!, $cursor: String) {
        search(query: $q, type: ISSUE, first: 100, after: $cursor) {
          issueCount ${pageInfo}
          nodes { ... on PullRequest { number createdAt mergedAt baseRefName author { __typename login } } }
        }
      }`, { q, cursor });
    expected ??= search.issueCount;
    if (search.issueCount !== expected || expected > 1000) throw new Error(`Unstable or oversized search: ${qualifier}`);
    return search;
  });
  if (new Set(prs.map(pr => pr.number)).size !== expected || prs.length !== expected ||
      prs.some(pr => {
        const time = Date.parse(pr[`${kind}At`]);
        return !pr.number || !pr.baseRefName || !(time >= from && time < from + week);
      })) {
    throw new Error(`Incomplete or out-of-range results: ${qualifier}`);
  }
  return prs;
}

const isCount = value => Number.isSafeInteger(value) && value >= 0;
const isTime = value => typeof value === 'string' && Number.isFinite(Date.parse(value)) &&
  new Date(value).toISOString() === value;
const record = (value, keys) => value && typeof value === 'object' &&
  Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key));
const mergeStats = ['all', 'bot', 'trailer', 'reviewed', 'noObservedReview', 'firstReviewToMerge'];
const mergeCounts = ['reviewSubmissions', 'reviewsWithSha', 'reviewedCommits', 'visibleThreads', 'resolvedThreads', 'outdatedThreads'];
const creationStats = ['firstReview', 'repeatReview', 'lastReviewToMerge', 'lastReviewToClose', 'distinctReviewedCommits'];
const creationCounts = ['opened', 'reviewSubmissions', 'reviewsWithSha'];
const states = ['merged', 'closed', 'open'];

function isDistribution(value) {
  return record(value, ['n', 'median', 'p75']) && isCount(value.n) && (value.n === 0
    ? value.median === null && value.p75 === null
    : [value.median, value.p75].every(n => Number.isFinite(n) && n >= 0));
}

export function validateReport(report, start, end) {
  const from = monday(start), until = monday(end);
  if (!record(report, ['repo', 'weeks']) || report.repo !== repo || from >= until ||
      !Array.isArray(report.weeks) || report.weeks.length !== (until - from) / week) {
    throw new Error('Invalid convergence report or unexpected week coverage');
  }
  for (const [index, row] of report.weeks.entries()) {
    const rowStart = from + index * week, rowEnd = rowStart + week;
    if (!record(row, ['start', 'endExclusive', 'mergeCollectedAt', 'creationCollectedAt', 'targets']) ||
        row.start !== dateOnly(rowStart) || row.endExclusive !== dateOnly(rowEnd) ||
        !isTime(row.mergeCollectedAt) || !isTime(row.creationCollectedAt) || !record(row.targets, targets)) {
      throw new Error(`Invalid convergence week: ${dateOnly(rowStart)}`);
    }
    for (const target of targets) {
      const { merges: m, creations: c } = row.targets[target] ?? {};
      if (!record(row.targets[target], ['merges', 'creations']) ||
          !record(m, [...mergeStats, ...mergeCounts]) || !record(c, [...creationStats, ...creationCounts, 'horizons']) ||
          !mergeStats.every(key => isDistribution(m[key]) && m[key].n <= m.all.n) ||
          !creationStats.every(key => isDistribution(c[key]) && c[key].n <= c.opened) ||
          !mergeCounts.every(key => isCount(m[key])) || !creationCounts.every(key => isCount(c[key])) ||
          m.reviewed.n + m.noObservedReview.n !== m.all.n || m.firstReviewToMerge.n !== m.reviewed.n ||
          m.reviewedCommits > m.reviewsWithSha || m.reviewsWithSha > m.reviewSubmissions ||
          m.resolvedThreads > m.visibleThreads || m.outdatedThreads > m.visibleThreads ||
          c.reviewsWithSha > c.reviewSubmissions || !Array.isArray(c.horizons) || c.horizons.length !== ages.length ||
          !c.horizons.every((h, i) => record(h, ['days', 'counts']) && h.days === ages[i] &&
            (rowEnd + h.days * day > Date.parse(row.creationCollectedAt) ? h.counts === null :
              record(h.counts, states) && states.every(key => isCount(h.counts[key])) &&
              states.reduce((sum, key) => sum + h.counts[key], 0) === c.opened))) {
        throw new Error(`Invalid convergence aggregates: ${row.start} (${target})`);
      }
    }
  }
}

export async function publishReport(path, report, start, end) {
  validateReport(report, start, end);
  const tmp = await mkdtemp(join(dirname(path), '.convergence-'));
  try {
    const staged = join(tmp, 'report.json');
    await writeFile(staged, `${JSON.stringify(report, null, 2)}\n`);
    validateReport(JSON.parse(await readFile(staged, 'utf8')), start, end);
    await rename(staged, path);
  } finally {
    await rm(tmp, { recursive: true, force: true });
  }
}

if (process.argv[1] && realpathSync(fileURLToPath(import.meta.url)) === realpathSync(process.argv[1])) {
  try {
    const [start, end, writeStart, writeEnd] = process.argv.slice(2);
    if (start === '--append') {
      const report = JSON.parse(await readFile(end, 'utf8'));
      const firstWeek = report.weeks?.[0]?.start;
      validateReport(report, firstWeek, report.weeks?.at(-1)?.endExclusive);
      const range = missingWeekRange(report);
      if (range) {
        const [newStart, until] = range;
        const earliest = report.weeks.find(row =>
          row.targets.main.creations.horizons.some(horizon => horizon.counts === null))?.start ?? newStart;
        const { weeks } = await collect(earliest, until);
        const existing = new Map(report.weeks.map(row => [row.start, row]));
        for (const row of weeks) {
          const previous = existing.get(row.start);
          if (!previous) continue;
          row.mergeCollectedAt = previous.mergeCollectedAt;
          for (const target of targets) row.targets[target].merges = previous.targets[target].merges;
        }
        const updated = { repo, weeks: report.weeks.filter(row => row.start < earliest).concat(weeks) };
        await publishReport(end, updated, firstWeek, until);
      } else {
        console.error('Convergence already covers all completed UTC weeks.');
      }
    } else if (start === '--write') {
      await publishReport(end, await collect(writeStart, writeEnd), writeStart, writeEnd);
    } else {
      console.log(JSON.stringify(await collect(start, end), null, 2));
    }
  } catch (error) {
    console.error(`Convergence collection failed: ${error.message}`);
    process.exitCode = 1;
  }
}
