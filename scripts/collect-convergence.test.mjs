import assert from 'node:assert/strict';
import { test } from 'node:test';
import { missingWeekRange, summarize } from './collect-convergence.mjs';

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
  const summary = summarize([
    pr(2, { author: actor('copilot[bot]'), commits: commits('Change\n\nCo-authored-by: Copilot App <bot@example.test>') }),
    pr(8, { author: actor('copilot', 'User'), commits: commits('Change\n\nCo-authored-by: GitHub Copilot <bot@example.test>') }),
    pr(4, { author: actor('another-copilot-bot'), commits: commits('Change\n\nCo-authored-by: Copilot <bot@example.test>\nNot a trailer block.') }),
    pr(6)
  ]);
  assert.deepEqual([
    summary.mergedPrs, summary.openToMergeHours,
    summary.copilotBotPrs, summary.botOpenToMergeHours,
    summary.copilotTrailerPrs, summary.trailerOpenToMergeHours
  ], [4, 5, 1, 2, 2, 5]);
});

test('counts review submissions separately from per-PR SHAs and links only qualifying threads', () => {
  const summary = summarize([
    pr(5, {
      reviews: [
        review('a', '08', 'sha'), review('b', '06', 'sha'), review('c', '07', null),
        review('post', '11', 'another'), review('human', '05', 'another', actor(reviewer.login, 'User')),
        { id: 'pending', author: reviewer, submittedAt: null }
      ],
      reviewThreads: [thread('a', true), thread('b', false), thread('human', true), thread('post', true), thread(null, true)]
    }),
    pr(3, { reviews: [review('d', '10', 'sha', actor('copilot-pull-request-reviewer'))] }),
    pr(2)
  ]);
  assert.deepEqual([
    summary.reviewedPrs, summary.reviewSubmissions, summary.reviewsWithSha,
    summary.reviewedCommits, summary.firstReviewToMergeHours, summary.visibleThreads, summary.resolvedThreads
  ], [2, 4, 3, 2, 2, 2, 1]);
  assert.equal(summarize([]).firstReviewToMergeHours, null);
});

test('catches up from the last saved week without fetching a partial UTC week', () => {
  const report = { repo: 'dotnet/aspnetcore', weeks: [{ endExclusive: '2026-11-30' }] };
  assert.equal(missingWeekRange(report, new Date('2026-12-07T07:59:59Z')), null);
  assert.deepEqual(missingWeekRange(report, new Date('2026-12-07T08:00:00Z')), ['2026-11-30', '2026-12-07']);
  assert.deepEqual(missingWeekRange(report, new Date('2026-12-22T01:00:00Z')), ['2026-11-30', '2026-12-21']);
});
