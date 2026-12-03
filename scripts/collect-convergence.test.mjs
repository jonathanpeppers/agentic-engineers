import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { missingWeekRange, outcomeAt, publishReport, summarizeCreations, summarizeMerges } from './collect-convergence.mjs';

const actor = (login, __typename = 'Bot') => ({ login, __typename });
const reviewer = actor('copilot-pull-request-reviewer[bot]');

function pr(hours, fields = {}) {
  return {
    createdAt: new Date(Date.UTC(2026, 10, 16, 10 - hours)).toISOString(),
    mergedAt: '2026-11-16T10:00:00Z',
    commits: [],
    reviews: [],
    reviewThreads: [],
    ...fields
  };
}

function review(id, hour, oid, author = reviewer) {
  return { id, author, submittedAt: `2026-11-16T${hour}:00:00Z`, commit: oid ? { oid } : null };
}

function thread(id, isResolved) {
  return { isResolved, comments: { nodes: [{ pullRequestReview: id ? { id } : null }] } };
}

test('separates bot and trailer attribution without treating prose or similar logins as signals', () => {
  const commits = message => [{ commit: { message } }];
  const summary = summarizeMerges([
    pr(2, { author: actor('copilot[bot]'), commits: commits('Change\n\nCo-authored-by: Copilot App <bot@example.test>') }),
    pr(8, { author: actor('copilot', 'User'), commits: commits('Change\n\nCo-authored-by: GitHub Copilot <bot@example.test>') }),
    pr(4, { author: actor('another-copilot-bot'), commits: commits('Change\n\nCo-authored-by: Copilot <bot@example.test>\nNot a trailer block.') }),
    pr(6)
  ]);
  assert.deepEqual([
    summary.all, summary.bot, summary.trailer
  ], [{ n: 4, median: 5, p75: 6 }, { n: 1, median: 2, p75: 2 }, { n: 2, median: 5, p75: 8 }]);
});

test('counts review submissions separately from per-PR SHAs and links only qualifying threads', () => {
  const summary = summarizeMerges([
    pr(5, {
      reviews: [
        review('a', '08', 'sha'), review('b', '06', 'sha'), review('c', '07', null),
        review('post', '11', 'another'), review('human', '05', 'another', actor(reviewer.login, 'User')),
        { id: 'pending', author: reviewer, submittedAt: null }
      ],
      reviewThreads: [{ ...thread('a', true), isOutdated: true }, thread('b', false), thread('human', true), thread('post', true), thread(null, true)]
    }),
    pr(3, { reviews: [review('d', '10', 'sha', actor('copilot-pull-request-reviewer'))] }),
    pr(2)
  ]);
  assert.deepEqual([
    summary.reviewed.n, summary.reviewSubmissions, summary.reviewsWithSha,
    summary.reviewedCommits, summary.firstReviewToMerge.median, summary.visibleThreads,
    summary.resolvedThreads, summary.outdatedThreads
  ], [2, 4, 3, 2, 2, 2, 1, 1]);
  assert.equal(summarizeMerges([]).firstReviewToMerge.median, null);
});

test('replays close and reopen at each PR age, keeping an immature horizon empty', () => {
  const opened = {
    createdAt: '2026-11-16T00:00:00Z',
    mergedAt: '2026-11-29T00:00:00Z',
    timelineItems: [
      { __typename: 'ClosedEvent', createdAt: '2026-11-20T00:00:00Z' },
      { __typename: 'ReopenedEvent', createdAt: '2026-11-24T00:00:00Z' }
    ],
    reviews: [review('first', '08', 'sha'), review('last', '18', 'sha')]
  };
  assert.equal(outcomeAt(opened, Date.parse('2026-11-25T00:00:00Z')), 'open');
  const result = summarizeCreations([opened], Date.parse('2026-11-23'), Date.parse('2026-12-10'));
  assert.deepEqual(result.horizons, [
    { days: 7, counts: { merged: 0, closed: 1, open: 0 } },
    { days: 14, counts: { merged: 1, closed: 0, open: 0 } },
    { days: 28, counts: null }
  ]);
  assert.deepEqual([result.firstReview.median, result.repeatReview.median,
    result.lastReviewToMerge.median, result.distinctReviewedCommits.median], [8, 10, 294, 1]);
});

test('CLI follows a symlinked directory, and a failed collection does not replace the target', t => {
  const temp = mkdtempSync(join(tmpdir(), 'convergence-test-'));
  t.after(() => rmSync(temp, { recursive: true, force: true }));
  const here = dirname(fileURLToPath(import.meta.url));
  const linked = join(temp, 'linked');
  symlinkSync(here, linked, 'dir');
  const file = join(temp, 'snapshot.json');
  writeFileSync(file, 'original');
  assert.throws(() => execFileSync(process.execPath, [join(linked, 'collect-convergence.mjs'),
    '--write', file, '2026-11-17', '2026-11-30'], { stdio: 'pipe' }), error =>
    error.status === 1 && /UTC Monday/.test(error.stderr.toString()));
  assert.equal(readFileSync(file, 'utf8'), 'original');
});

test('rejects invalid aggregates and missing expected weeks before replacing the snapshot', async t => {
  const temp = mkdtempSync(join(tmpdir(), 'convergence-test-'));
  t.after(() => rmSync(temp, { recursive: true, force: true }));
  const file = join(temp, 'snapshot.json');
  writeFileSync(file, 'original');
  const row = {
    start: '2026-11-16', endExclusive: '2026-11-23',
    mergeCollectedAt: '2026-12-21T00:00:00.000Z', creationCollectedAt: '2026-12-21T00:00:00.000Z',
    targets: Object.fromEntries(['main', 'other'].map(target => [target, {
      merges: summarizeMerges([]), creations: summarizeCreations([], Date.parse('2026-11-23'), Date.parse('2026-12-21'))
    }]))
  };
  const report = { repo: 'dotnet/aspnetcore', weeks: [row] };
  await assert.rejects(publishReport(file, report, '2026-11-16', '2026-11-30'), /week coverage/);
  row.targets.main.creations.horizons[0].counts.open = 1;
  await assert.rejects(publishReport(file, report, '2026-11-16', '2026-11-23'), /Invalid convergence aggregates/);
  assert.equal(readFileSync(file, 'utf8'), 'original');
  row.targets.main.creations.horizons[0].counts.open = 0;
  await publishReport(file, report, '2026-11-16', '2026-11-23');
  assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')), report);
});

test('catches up from the last saved week without fetching a partial UTC week', () => {
  const report = { repo: 'dotnet/aspnetcore', weeks: [{ endExclusive: '2026-11-30' }] };
  assert.equal(missingWeekRange(report, new Date('2026-12-07T07:59:59Z')), null);
  assert.deepEqual(missingWeekRange(report, new Date('2026-12-07T08:00:00Z')), ['2026-11-30', '2026-12-07']);
  assert.deepEqual(missingWeekRange(report, new Date('2026-12-22T01:00:00Z')), ['2026-11-30', '2026-12-21']);
});
