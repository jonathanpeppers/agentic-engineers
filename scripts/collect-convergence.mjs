import { execFile } from 'node:child_process';
import { realpathSync } from 'node:fs';
import { mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const exec = promisify(execFile);
const repo = 'dotnet/aspnetcore';
const target = 'main';
const day = 86_400_000;
const week = 7 * day;
const bins = 5; // 0, 1, 2, 3, 4+
const pageInfo = 'pageInfo { hasNextPage endCursor }';
const reviewFields = `${pageInfo} nodes { author { __typename login } submittedAt commit { oid } }`;
const dateOnly = time => new Date(time).toISOString().slice(0, 10);

async function graphql(query, variables = {}) {
  const args = ['api', '--hostname', 'github.com', 'graphql', '-f', `query=${query}`];
  for (const [key, value] of Object.entries(variables)) {
    if (value !== null) args.push(typeof value === 'number' ? '-F' : '-f', `${key}=${value}`);
  }
  const { stdout } = await exec('gh', args, { maxBuffer: 8 * 1024 * 1024 });
  const response = JSON.parse(stdout);
  if (response.errors?.length || !response.data) throw new Error('GitHub returned incomplete GraphQL data');
  return response.data;
}

export function roundDistribution(prs) {
  const counts = Array(bins).fill(0);
  for (const pr of prs) {
    const opened = Date.parse(pr.createdAt);
    const merged = Date.parse(pr.mergedAt);
    const shas = new Set();
    for (const review of pr.reviews) {
      const submitted = Date.parse(review.submittedAt);
      if (review.author?.__typename === 'Bot' &&
          /^copilot-pull-request-reviewer(?:\[bot\])?$/i.test(review.author.login) &&
          submitted >= opened && submitted <= merged && review.commit?.oid) {
        shas.add(review.commit.oid);
      }
    }
    counts[Math.min(shas.size, bins - 1)]++;
  }
  return counts;
}

async function paginate(fetchPage, page) {
  const nodes = [];
  page ??= await fetchPage(null);
  while (true) {
    nodes.push(...page.nodes);
    if (!page.pageInfo.hasNextPage) return nodes;
    if (!page.pageInfo.endCursor) throw new Error('GitHub returned a page without a continuation cursor');
    page = await fetchPage(page.pageInfo.endCursor);
  }
}

async function searchWeek(from) {
  const range = `${dateOnly(from)}..${dateOnly(from + week - day)}`;
  const q = `repo:${repo} is:pr is:merged base:${target} merged:${range}`;
  let expected;
  const prs = await paginate(async cursor => {
    const { search } = await graphql(`
      query($q: String!, $cursor: String) {
        search(query: $q, type: ISSUE, first: 100, after: $cursor) {
          issueCount ${pageInfo}
          nodes { ... on PullRequest { number createdAt mergedAt baseRefName } }
        }
      }`, { q, cursor });
    expected ??= search.issueCount;
    if (search.issueCount !== expected || expected > 1000) throw new Error(`Unstable or oversized search: ${range}`);
    return search;
  });
  if (prs.length !== expected || new Set(prs.map(pr => pr.number)).size !== expected ||
      prs.some(pr => {
        const opened = Date.parse(pr.createdAt), merged = Date.parse(pr.mergedAt);
        return !Number.isSafeInteger(pr.number) || pr.number <= 0 || pr.baseRefName !== target ||
          !(opened <= merged && merged >= from && merged < from + week);
      })) {
    throw new Error(`Incomplete or out-of-range merge results: ${range}`);
  }
  return prs;
}

async function loadReviews(prs) {
  const fields = prs.map(({ number }, i) => `pr${i}: pullRequest(number: ${number}) {
    reviews(first: 50) { ${reviewFields} }
  }`);
  const { repository } = await graphql(`
    query { repository(owner: "dotnet", name: "aspnetcore") { ${fields.join('\n')} } }
  `);
  for (const [i, pr] of prs.entries()) {
    pr.reviews = await paginate(async cursor => {
      const { repository } = await graphql(`
        query($number: Int!, $cursor: String!) {
          repository(owner: "dotnet", name: "aspnetcore") {
            pullRequest(number: $number) { reviews(first: 50, after: $cursor) { ${reviewFields} } }
          }
        }`, { number: pr.number, cursor });
      return repository.pullRequest.reviews;
    }, repository[`pr${i}`].reviews);
  }
}

function monday(date) {
  if (/^\d{4}-\d{2}-\d{2}$/.test(date)) {
    const parsed = new Date(`${date}T00:00:00Z`);
    if (parsed.getUTCDay() === 1 && dateOnly(parsed) === date) return +parsed;
  }
  throw new Error('Start and exclusive end must be UTC Monday dates (YYYY-MM-DD)');
}

export function missingWeekRange(report, now = new Date()) {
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
  const { repository } = await graphql('query { repository(owner: "dotnet", name: "aspnetcore") { isPrivate } }');
  if (repository?.isPrivate !== false) throw new Error(`Not collecting from a non-public repository: ${repo}`);
  const weeks = [];
  for (let from = since; from < until; from += week) {
    const prs = await searchWeek(from);
    for (let i = 0; i < prs.length; i += 40) {
      const batches = [i, i + 10, i + 20, i + 30].filter(offset => offset < prs.length);
      await Promise.all(batches.map(offset => loadReviews(prs.slice(offset, offset + 10))));
    }
    weeks.push({
      start: dateOnly(from),
      endExclusive: dateOnly(from + week),
      mergedPrs: prs.length,
      rounds: roundDistribution(prs)
    });
  }
  const report = { repo, target, weeks };
  validateReport(report, start, end);
  return report;
}

const isCount = value => Number.isSafeInteger(value) && value >= 0;
const record = (value, keys) => value && typeof value === 'object' &&
  Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key));

export function validateReport(report, start, end) {
  const from = monday(start), until = monday(end);
  if (!record(report, ['repo', 'target', 'weeks']) || report.repo !== repo || report.target !== target ||
      from >= until || !Array.isArray(report.weeks) || report.weeks.length !== (until - from) / week) {
    throw new Error('Invalid convergence report or unexpected week coverage');
  }
  for (const [index, row] of report.weeks.entries()) {
    const rowStart = from + index * week;
    if (!record(row, ['start', 'endExclusive', 'mergedPrs', 'rounds']) ||
        row.start !== dateOnly(rowStart) || row.endExclusive !== dateOnly(rowStart + week) ||
        !isCount(row.mergedPrs) || !Array.isArray(row.rounds) || row.rounds.length !== bins ||
        !row.rounds.every(isCount) || row.rounds.reduce((sum, count) => sum + count, 0) !== row.mergedPrs) {
      throw new Error(`Invalid convergence week: ${dateOnly(rowStart)}`);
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
    const [mode, path, start, end] = process.argv.slice(2);
    if (mode === '--append') {
      const report = JSON.parse(await readFile(path, 'utf8'));
      const firstWeek = report.weeks?.[0]?.start;
      validateReport(report, firstWeek, report.weeks?.at(-1)?.endExclusive);
      const range = missingWeekRange(report);
      if (range) {
        const next = await collect(...range);
        report.weeks.push(...next.weeks);
        await publishReport(path, report, firstWeek, range[1]);
      } else {
        console.error('Convergence already covers all completed UTC weeks.');
      }
    } else if (mode === '--write') {
      await publishReport(path, await collect(start, end), start, end);
    } else {
      console.log(JSON.stringify(await collect(mode, path), null, 2));
    }
  } catch (error) {
    console.error(`Convergence collection failed: ${error.message}`);
    process.exitCode = 1;
  }
}
