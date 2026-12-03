import { execFile } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { promisify } from 'node:util';
import { pathToFileURL } from 'node:url';

const exec = promisify(execFile);
const repo = 'dotnet/aspnetcore';
const day = 86_400_000;
const week = 7 * day;
const pageInfo = 'pageInfo { hasNextPage endCursor }';
const connections = {
  commits: 'nodes { commit { message } }',
  reviews: 'nodes { id author { __typename login } submittedAt commit { oid } }',
  reviewThreads: 'nodes { isResolved comments(first: 1) { nodes { pullRequestReview { id } } } }'
};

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

function medianHours(values) {
  if (!values.length) return null;
  values.sort((a, b) => a - b);
  const mid = Math.floor(values.length / 2);
  const medianMs = (values[mid] + values[Math.floor((values.length - 1) / 2)]) / 2;
  return Math.round(10 * medianMs / (day / 24)) / 10;
}

export function summarize(prs) {
  const all = [], bot = [], trailer = [], reviewToMerge = [];
  let reviewSubmissions = 0, reviewedCommits = 0, reviewsWithSha = 0;
  let visibleThreads = 0, resolvedThreads = 0;
  for (const pr of prs) {
    const merged = Date.parse(pr.mergedAt);
    const duration = merged - Date.parse(pr.createdAt);
    all.push(duration);
    if (isBot(pr.author, 'copilot', 'copilot-swe-agent')) bot.push(duration);
    if (pr.commits.some(({ commit }) => hasCopilotTrailer(commit.message))) trailer.push(duration);

    const nativeReviews = pr.reviews.filter(r =>
      isBot(r.author, 'copilot-pull-request-reviewer') && r.submittedAt && Date.parse(r.submittedAt) <= merged);
    if (!nativeReviews.length) continue;
    reviewToMerge.push(merged - Math.min(...nativeReviews.map(r => Date.parse(r.submittedAt))));
    reviewSubmissions += nativeReviews.length;
    const shas = nativeReviews.map(r => r.commit?.oid).filter(Boolean);
    reviewsWithSha += shas.length;
    reviewedCommits += new Set(shas).size;

    const reviewIds = new Set(nativeReviews.map(r => r.id));
    for (const thread of pr.reviewThreads) {
      if (!reviewIds.has(thread.comments.nodes[0]?.pullRequestReview?.id)) continue;
      visibleThreads++;
      if (thread.isResolved) resolvedThreads++;
    }
  }
  return {
    mergedPrs: all.length,
    openToMergeHours: medianHours(all),
    copilotBotPrs: bot.length,
    botOpenToMergeHours: medianHours(bot),
    copilotTrailerPrs: trailer.length,
    trailerOpenToMergeHours: medianHours(trailer),
    reviewedPrs: reviewToMerge.length,
    reviewSubmissions,
    reviewsWithSha,
    reviewedCommits,
    firstReviewToMergeHours: medianHours(reviewToMerge),
    visibleThreads,
    resolvedThreads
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

async function loadDetails(pr) {
  const fetchConnections = async (names, cursor) => {
    const fields = names.map(name =>
      `${name}(first: 100, after: $cursor) { ${pageInfo} ${connections[name]} }`).join('\n');
    const { repository } = await graphql(`
      query($number: Int!, $cursor: String) {
        repository(owner: "dotnet", name: "aspnetcore") {
          pullRequest(number: $number) { ${fields} }
        }
      }`, { number: pr.number, cursor });
    return repository.pullRequest;
  };
  const names = Object.keys(connections);
  const first = await fetchConnections(names, null);
  for (const name of names) {
    pr[name] = await paginate(async cursor => (await fetchConnections([name], cursor))[name], first[name]);
  }
  return pr;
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
  const weeks = [];
  for (let from = since; from < until; from += week) {
    const weekStart = dateOnly(from), weekEnd = dateOnly(from + week);
    const q = `repo:${repo} is:pr is:merged merged:${weekStart}..${dateOnly(from + week - day)}`;
    let expected;
    const prs = await paginate(async cursor => {
      const { search } = await graphql(`
        query($q: String!, $cursor: String) {
          search(query: $q, type: ISSUE, first: 100, after: $cursor) {
            issueCount ${pageInfo}
            nodes { ... on PullRequest { number createdAt mergedAt author { __typename login } } }
          }
        }`, { q, cursor });
      expected ??= search.issueCount;
      if (search.issueCount !== expected || expected > 1000) throw new Error(`Unstable or oversized search: ${weekStart}`);
      return search;
    });
    if (new Set(prs.map(pr => pr.number)).size !== expected || prs.length !== expected ||
        prs.some(pr => !pr.number || !(Date.parse(pr.mergedAt) >= from && Date.parse(pr.mergedAt) < from + week))) {
      throw new Error(`Incomplete or out-of-range merge results: ${weekStart}`);
    }
    const details = [];
    for (let i = 0; i < prs.length; i += 4) {
      details.push(...await Promise.all(prs.slice(i, i + 4).map(loadDetails)));
    }
    weeks.push({ start: weekStart, endExclusive: weekEnd, collectedAt: new Date().toISOString(), ...summarize(details) });
  }
  return { repo, weeks };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const [start, end] = process.argv.slice(2);
    if (start === '--append') {
      const report = JSON.parse(await readFile(end, 'utf8'));
      const range = missingWeekRange(report);
      if (range) {
        const { weeks } = await collect(...range);
        console.log(JSON.stringify({ repo, weeks: report.weeks.concat(weeks) }, null, 2));
      } else {
        console.error('Convergence already covers all completed UTC weeks.');
      }
    } else {
      console.log(JSON.stringify(await collect(start, end), null, 2));
    }
  } catch (error) {
    console.error(`Convergence collection failed: ${error.message}`);
    process.exitCode = 1;
  }
}
