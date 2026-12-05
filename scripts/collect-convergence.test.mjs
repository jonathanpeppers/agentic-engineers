import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { missingWeekRange, publishReport, roundDistribution } from './collect-convergence.mjs';

const actor = (login, __typename = 'Bot') => ({ login, __typename });
const reviewer = actor('copilot-pull-request-reviewer[bot]');

function pr(reviews) {
  return { createdAt: '2026-11-16T05:00:00Z', mergedAt: '2026-11-16T10:00:00Z', reviews };
}

function review(oid, hour = '08', author = reviewer) {
  return { author, submittedAt: `2026-11-16T${hour}:00:00Z`, commit: oid ? { oid } : null };
}

test('counts distinct visible native review SHAs per PR between creation and merge', () => {
  const noise = [
    review('before', '04'), review('after', '11'), review(null),
    review('human', '08', actor(reviewer.login, 'User')),
    review('other-bot', '08', actor('another-copilot-reviewer')),
    { ...review('pending'), submittedAt: null }
  ];
  assert.deepEqual(roundDistribution([
    pr(noise),
    pr([review('same', '06'), review('same'), ...noise]),
    pr([review('same', '05'), review('next', '10', actor('copilot-pull-request-reviewer'))]),
    pr(['a', 'b', 'c'].map(sha => review(sha))),
    pr(['a', 'b', 'c', 'd', 'e'].map(sha => review(sha)))
  ]), [1, 1, 1, 1, 1]);
});

test('CLI follows a symlinked directory without replacing the snapshot on failure', t => {
  const temp = mkdtempSync(join(tmpdir(), 'convergence-test-'));
  t.after(() => rmSync(temp, { recursive: true, force: true }));
  const linked = join(temp, 'linked');
  symlinkSync(dirname(fileURLToPath(import.meta.url)), linked, 'dir');
  const file = join(temp, 'snapshot.json');
  writeFileSync(file, 'original');
  assert.throws(() => execFileSync(process.execPath, [join(linked, 'collect-convergence.mjs'),
    '--write', file, '2026-11-17', '2026-11-30'], { stdio: 'pipe' }), error =>
    error.status === 1 && /UTC Monday/.test(error.stderr.toString()));
  assert.equal(readFileSync(file, 'utf8'), 'original');
});

test('rejects invalid counts and missing weeks before replacing the snapshot', async t => {
  const temp = mkdtempSync(join(tmpdir(), 'convergence-test-'));
  t.after(() => rmSync(temp, { recursive: true, force: true }));
  const file = join(temp, 'snapshot.json');
  writeFileSync(file, 'original');
  const row = { start: '2026-11-16', endExclusive: '2026-11-23', mergedPrs: 2, rounds: [1, 1, 0, 0, 0] };
  const snapshot = { repos: [
    { repo: 'dotnet/aspnetcore', target: 'main', weeks: [row] },
    { repo: 'dotnet/maui', target: 'main', weeks: [{ ...row, mergedPrs: 0, rounds: [0, 0, 0, 0, 0] }] }
  ] };
  await assert.rejects(publishReport(file, { repos: snapshot.repos.slice(0, 1) }, '2026-11-16', '2026-11-23'), /all configured repositories/);
  await assert.rejects(publishReport(file, snapshot, '2026-11-16', '2026-11-30'), /week coverage/);
  row.rounds[0] = 2;
  await assert.rejects(publishReport(file, snapshot, '2026-11-16', '2026-11-23'), /Invalid convergence week/);
  assert.equal(readFileSync(file, 'utf8'), 'original');
  row.rounds[0] = 1;
  await publishReport(file, snapshot, '2026-11-16', '2026-11-23');
  assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')), snapshot);
});

test('catches up from the last saved week after the indexing buffer', () => {
  const report = { repos: [{ weeks: [{ endExclusive: '2026-11-30' }] }] };
  assert.equal(missingWeekRange(report, new Date('2026-12-07T07:59:59Z')), null);
  assert.deepEqual(missingWeekRange(report, new Date('2026-12-07T08:00:00Z')), ['2026-11-30', '2026-12-07']);
  assert.deepEqual(missingWeekRange(report, new Date('2026-12-22T01:00:00Z')), ['2026-11-30', '2026-12-21']);
});
