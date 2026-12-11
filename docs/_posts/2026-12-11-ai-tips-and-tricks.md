---
layout: post
title: "AI Tips and Tricks"
author: "Jonathan Peppers"
excerpt: "Practical workflows for shipping production code with AI agents: running a daily session review automation, turning messy drafts into clean PRs with a finish skill, cutting fresh worktree builds from 13 minutes to under 5, and speeding up CI in dotnet/android."
tags:
  - copilot
  - ai-agents
  - automation
  - code-review
  - performance
---

# AI Tips and Tricks

*December 2026 — Jonathan Peppers*

Last year on the .NET Blog, I wrote about [how the .NET MAUI team uses GitHub Copilot](https://devblogs.microsoft.com/dotnet/maui-team-copilot-tips/) — starting with `.github/copilot-instructions.md`, setup workflows, and MCP servers.

My workflow has changed quite a bit since then. Today, I do almost all of my development in the [GitHub Copilot app](https://github.com/github/app), running several agent sessions in parallel across repositories like [dotnet/android](https://github.com/dotnet/android) and [dotnet/maui](https://github.com/dotnet/maui). While my examples below come from GitHub Copilot and .NET, most of these tricks apply just as well to Claude Code, Gemini CLI, OpenAI Codex, or any coding agent that reads Markdown files and runs commands in Git branches.

Here are four practical changes that have made the biggest difference in our day-to-day work.

## Tip 1: Automate a Daily Review of Your Sessions

In that earlier post, I mentioned thinking of AI mistakes as _"debugging" your `copilot-instructions.md` file_. When you run multiple agent sessions every day, doing that by hand one chat at a time stops scaling. You start noticing the same problems repeat across sessions:

- An agent tries to run a build script we deleted last week.
- `git add -A` stages a stale Git submodule commit after a rebase.
- Ten tool calls get wasted searching the wrong directory.
- Two parallel sessions try to deploy to the same attached Android device at the same time.

To stay ahead of this, I set up a **Daily workflow review** automation in the [GitHub Copilot app](https://github.com/github/app) that runs every morning at 6:00 AM. It queries the last 24 hours of session history across all of my repositories and chats, looks at where sessions struggled or wasted time, and gives me at most **three evidence-backed recommendations** — each with a short prompt I can hand straight to a coding session.

> **Note:** Make sure this automation is strictly _read-only_. It should not edit files, run builds, or open pull requests on its own. Reviewing the short morning report yourself keeps `.github/copilot-instructions.md` and `AGENTS.md` from filling up with noisy rules you don't actually want.

Here's a simplified version of the prompt you can use in a Copilot automation — or run on a schedule (`cron` / Task Scheduler) with Claude Code, Gemini CLI, or Codex pointed at your local session transcripts:

```markdown
Review my agent session history across all repositories for the past 24 hours.
This is a read-only recommendation task — do not edit files, run builds, or open PRs.

1. Find every session active in the last 24 hours and inspect its turns and tool calls.
2. Identify recurring mistakes, instruction gaps, wasted tool calls, avoidable retries,
   and build or CI delays. Distinguish observed facts from guesses.
3. Skip issues that are already addressed in current instructions or skills.
4. Produce at most the 3 highest-value recommendations. For each, include:
   - Repository or cross-repository scope
   - Concise problem statement with session evidence
   - Exact skill, instruction file, or script to update
   - A short, self-contained task prompt I can assign to a coding session
```

A few recent fixes in [dotnet/android](https://github.com/dotnet/android) that came out of reviewing real session mistakes:

- **Preventing stale submodule commits ([dotnet/android#14093](https://github.com/dotnet/android/pull/14093)):** After merging or rebasing a base branch, `git add -A` occasionally staged old commits under `external/`, and squashing stacked branches could pull in lower-layer commits. Updating our review and `finish` skills to check `git status --short -- external` and sync stack layers first stopped this.
- **Requiring numbers on performance PRs ([dotnet/android#13986](https://github.com/dotnet/android/pull/13986)):** Agents liked to claim speed or size wins in pull request descriptions without measuring them. Our skill rules now require a before/after table with the exact command — or an explicit note that the gain is expected, not measured.
- **Refreshing build and device guidance ([dotnet/android#14091](https://github.com/dotnet/android/pull/14091)):** Parallel worktree sessions were loading stale MSBuild task assemblies from NuGet caches, colliding on my four attached Android devices, or trying to run old `make` targets removed from `main`. Updating the repo instructions and helper scripts cleaned all three up.

## Tip 2: Create a `finish` Skill for Turning "AI Slop" into a Real PR

Skills are Markdown files (`SKILL.md`) checked into your repository — for example under `.github/skills/` — for tasks you repeat all the time. Because they are plain text, any AI coding agent can read and follow them.

In `dotnet/android`, we have skills for [addressing review comments](https://github.com/dotnet/android/blob/main/.github/skills/address-review/SKILL.md), [checking CI failures](https://github.com/dotnet/android/blob/main/.github/skills/ci-status/SKILL.md), and [managing stacked PRs](https://github.com/dotnet/android/blob/main/.github/skills/gh-stack/SKILL.md), but my most useful one by far is [`finish`](https://github.com/dotnet/android/blob/main/.github/skills/finish/SKILL.md) ([dotnet/android#13892](https://github.com/dotnet/android/pull/13892)).

AI agents are great at getting a bug fix or feature working, and bad at knowing when to stop. Left alone, a working branch from an agent usually has classic "AI slop":

- Helper classes, wrappers, and options that only have one caller
- `#pragma warning disable` or `!` null-forgiving operators hiding warnings
- Comments that just repeat the next line of code (`// Check that abi is not null`)
- Seven unit tests that restate the implementation line for line, or `Thread.Sleep` calls that flake in CI
- Several fixup commits and a long, wordy pull request description

Handing a PR like that to a teammate just pushes the cleanup work onto _human_ reviewers. Over three weeks, I noticed I was typing the same cleanup instructions at the end of ~20 sessions. Moving that checklist into `finish` meant I could just type `finish` at the end of a session instead.

Here's a condensed example of `.github/skills/finish/SKILL.md` that you can drop into any repo (see the full [`dotnet/android` `finish` skill](https://github.com/dotnet/android/blob/main/.github/skills/finish/SKILL.md) for submodule and stacked-PR handling):

```markdown
---
name: finish
description: >-
  Simplifies, trims tests, rubber-ducks, squashes, and opens the PR. Use for
  "finish", "wrap up", or "clean up and open a PR".
---

# Finish a change

Do these steps in order on the full change, including uncommitted and untracked files:

- [ ] 1. Simplify and remove AI slop
- [ ] 2. Remove or simplify overkill tests
- [ ] 3. Validate
- [ ] 4. Rubber-duck review
- [ ] 5. Squash into one commit and push
- [ ] 6. Open the PR

## 1. Simplify

Read the full diff. Remove unneeded comments, defensive checks, wrappers, options,
and abstractions without a caller. Remove unrelated changes. Do not add net code.

## 2. Tests

Ask: are any new tests overkill? Remove tests that restate the implementation,
duplicate other tests, or slow CI. Keep tests the user asked for.

## 3. Validate

If steps 1–2 changed code, or the change is not validated yet, run the smallest
sufficient test command. Record each command and its result for the PR.

## 4. Rubber duck

Always do this step, also for small changes. Launch a `rubber-duck` sub-agent using
a different model and give it the base branch, the goal of the change, and the diff.
Fix real bugs only; ignore style comments. Validate again after fixes.

## 5. Squash and push

Never use `git commit --amend`. If the branch is already on `origin`, ask before
you squash. Otherwise squash onto `merge-base` into one commit (`[Component] Summary`)
and push once:

    git add -A
    git reset --soft $(git merge-base origin/main HEAD)
    git commit -F <message-file>
    git push -u origin HEAD

## 6. Open the PR

Write a plain, short description: why before what, no filler. If the PR claims a
speed, size, or time improvement, include a measured before/after table with the
exact command — otherwise state that the benefit is expected, not measured.
```

In `dotnet/android`, steps 1 and 2 also point to [`ai-pitfalls.md`](https://github.com/dotnet/android/blob/main/.github/skills/code-review/references/ai-pitfalls.md) and [`testing-rules.md`](https://github.com/dotnet/android/blob/main/.github/skills/code-review/references/testing-rules.md), where we keep repo-specific examples of patterns we reject in review.

### Testing the `finish` Skill

Before merging [dotnet/android#13892](https://github.com/dotnet/android/pull/13892), I used [vally](https://microsoft.github.io/vally/) to test whether the skill actually worked: 3 runs _with_ `finish` vs. 3 runs _without_ it, starting from the same messy branch (two commits, one uncommitted edit, deliberate AI slop, and seven redundant unit tests):

| Check | Without `finish` | With `finish` |
|-------|:----------------:|:-------------:|
| Simplified the code (removed slop) | 0/3 | **3/3** |
| Trimmed overkill tests | 0/3 | **3/3** |
| Kept uncommitted edit, 1 commit, pushed | 0/3 | **3/3** |
| Rubber-duck review with a second model | 0/3 | **3/3** |
| `[Component] Summary` and plain PR body | 1/3 | **3/3** |

Running an eval caught bugs in my first draft of the skill right away. Initially, every run skipped step 4 because the change was "only 3 lines" — adding _"Always do this step, also for small changes"_ fixed it.

The catch is time and tokens: a run with `finish` took ~18 minutes and ~4.5× the tokens compared to 4.6 minutes without it (most of that time is the cross-model rubber-duck review). Spending an extra ~13 minutes of background agent time so a human reviewer gets a clean, small PR has been well worth it.

## Tip 3: Speed Up Fresh Worktree Builds

When you work by hand in a single checkout, you rarely do a full clean build. You build the repo once and live on incremental builds for days.

With parallel AI agents, the opposite happens. The [GitHub Copilot app](https://github.com/github/app) creates a fresh `git worktree` for every local session (and worktree workflows in Claude Code, Gemini, and Codex do the same). Every new session starts with _no_ `bin` folder. If a clean build takes 13 minutes, every task sits waiting 13 minutes before the agent can run its first test — or worse, the agent skips building and guesses.

### `dotnet/android`: 13 Minutes Down to Under 5

On Windows (`Debug` configuration, starting with no `bin` directory), our old `build.cmd` workflow took **13 minutes 1 second** (`781s` total: `Prepare` `71s`, `Build` `481s`, and `PackDotNet` `229s`).

Simon Rozsival and I grabbed MSBuild `.binlog` files from clean worktree builds and started knocking out the slowest steps. Two clean runs on `main` came in at **4 minutes 22 seconds** (`261.9s`) and **4 minutes 41 seconds** (`281.0s`) — **64–66% faster, saving ~8.5 minutes per fresh worktree**:

![Fresh worktree clean build time in dotnet/android: 13m 01s down to 4m 22s and 4m 41s](/assets/images/dotnet-android-clean-build.svg)

Here are the changes that added up:

| Pull Request | Change | Measured Impact |
|--------------|--------|-----------------|
| [dotnet/android#13914](https://github.com/dotnet/android/pull/13914) | Skip 7 CMake compiler-flag checks that our pinned NDK always rejected | Avoided repeated test compiles across 14 CMake configure steps (~90 checks each) |
| [dotnet/android#13918](https://github.com/dotnet/android/pull/13918) | Spawn 2 child processes instead of 24 in `ConfigureLocalWorkload` | Local workload setup: **175.4s → 38.6s** |
| [dotnet/android#13919](https://github.com/dotnet/android/pull/13919) | Fix `build.cmd` (which ran `Prepare` twice!) and stop packing 32 NuGet packages (265 MB) locally | Dropped `PackDotNet` from local worktree builds |
| [dotnet/android#13931](https://github.com/dotnet/android/pull/13931) | Run local workload setup steps in parallel | Mean setup time: **43.4s → 26.2s** |
| [dotnet/android#13943](https://github.com/dotnet/android/pull/13943) | Combine Gradle calls into two composite invocations | Build step: **126–144s → 107–113s** |
| [dotnet/android#14003](https://github.com/dotnet/android/pull/14003) | Start native runtime builds without waiting on Java runtime and R8 | Native build path: **228.9s → 202.6s** |

> **Note:** Take the overall before/after total with a grain of salt. These runs were recorded on a shared dev machine with warm tool caches, and [dotnet/android#13896](https://github.com/dotnet/android/pull/13896) also made Android 37.2 the only stable .NET 12 target — so `main` builds fewer Android API levels than before, and not 100% of the drop comes from build optimizations alone.

Simon also moved SDK orchestration out of `Makefile`, `build.sh`, and `build.cmd` into `dotnet build Microsoft.Android.slnx` ([dotnet/android#13991](https://github.com/dotnet/android/pull/13991)). That turned out to be a nice bonus for AI agents: every model already knows `dotnet build`, whereas custom build scripts always needed extra instructions. Simon also has a draft PR open ([dotnet/android#13774](https://github.com/dotnet/android/pull/13774)) to make no-op incremental builds faster (**17.7s → 12.7s** median so far, aiming for under a second).

## Tip 4: Speed Up Overall CI Time

Once fresh worktrees build in under 5 minutes and `finish` turns out clean PRs, **CI becomes the bottleneck to actually merging work**. Waiting two hours for checks slows down addressing review comments, and running a huge test matrix when you only edited a Markdown file burns VM time for no reason.

In `dotnet/android`, Simon and I tackled CI time from two sides: speeding up the build and test jobs themselves, and skipping jobs a PR doesn't need.

![dotnet/android CI time improvements across test slices, SDK setup, parallel tests, and PR fast paths](/assets/images/dotnet-android-ci-improvements.svg)

### Faster Jobs, Caches, and Test Slices

| Pull Request | Change | Measured Result |
|--------------|--------|-----------------|
| [dotnet/android#14001](https://github.com/dotnet/android/pull/14001) | Split Windows MSBuild tests from 7 slices to 10 | Stage time **110.9 → 77.4 min** (-30.2%), at a cost of 2.7% more Windows VM time |
| [dotnet/android#13949](https://github.com/dotnet/android/pull/13949) | Rework Android SDK setup and drop redundant cache restores | macOS build **20.6 → 7.8 min**; saved **102.8 min** of cache restores across 9 macOS slices; Windows SDK setup **~10 → ~4 min** per slice |
| [dotnet/android#13963](https://github.com/dotnet/android/pull/13963) | Run MSBuild test methods in parallel | 65-test local sample (4 workers): **253.8s → 125.3s** |
| [dotnet/android#13826](https://github.com/dotnet/android/pull/13826) | Move 53 slow build tests (out of 1,866) to nightly `main` builds | PRs run the other 1,813 tests; nightly builds still run all 1,866 |

*(Each row compares a pair of runs from that PR. Since stages overlap and CI times vary from run to run, don't add these numbers together into a single pipeline total.)*

### Classify Each PR Up Front

Before, a pull request that only touched documentation ran our full 38-job matrix — roughly **40 VM-hours** of work. When you're updating `.github/skills/` and docs multiple times a week, you feel that quickly!

We added a classifier job at the start of CI ([dotnet/android#13951](https://github.com/dotnet/android/pull/13951), [dotnet/android#14007](https://github.com/dotnet/android/pull/14007)) to check which files changed before spinning up test VMs:

- **Docs-only PRs:** finish in **~40 seconds** ([dotnet/android#13951](https://github.com/dotnet/android/pull/13951)).
- **`.github`-only PRs (skills, instructions, workflows):** also skip the test matrix ([dotnet/android#14007](https://github.com/dotnet/android/pull/14007)).
- **API-docs-only PRs:** run 3 product builds, skipping 34 test VMs ([dotnet/android#13951](https://github.com/dotnet/android/pull/13951)).

Looking at 100 recent PRs, ~9% hit the docs or API-docs fast paths.

Next up, Simon has a draft PR in review ([dotnet/android#14034](https://github.com/dotnet/android/pull/14034)) to skip unaffected test projects on _code_ changes too. It combines two checks: a file-based C# script (`select-test-stages.cs`) that maps changed paths to test projects, plus a **build-output diff** that builds the PR base, builds the PR incrementally, and compares file hashes in `bin/`. If neither signal says a test project is affected, CI skips it.

## Conclusion

None of these improvements required waiting on a brand-new AI model. Most of the wins came from treating agent friction the same way we treat any other developer-productivity or build-performance problem:

- **Review your sessions daily** so recurring mistakes turn into better skills, instructions, and scripts.
- **Put end-of-task cleanup in a `finish` skill** so agents clean up their own slop before a human reviews the PR.
- **Measure clean worktree builds** since parallel agents start with no `bin` folder on every task.
- **Keep CI fast and proportional** so merging PRs stays quick.

## Links

- **GitHub Copilot app:** [github.com/github/app](https://github.com/github/app)
- **Earlier post:** [How the .NET MAUI Team uses GitHub Copilot for Productivity](https://devblogs.microsoft.com/dotnet/maui-team-copilot-tips/)
- **`finish` skill:** [dotnet/android `.github/skills/finish/SKILL.md`](https://github.com/dotnet/android/blob/main/.github/skills/finish/SKILL.md) ([dotnet/android#13892](https://github.com/dotnet/android/pull/13892))
- **AI review rules:** [`ai-pitfalls.md`](https://github.com/dotnet/android/blob/main/.github/skills/code-review/references/ai-pitfalls.md) · [`testing-rules.md`](https://github.com/dotnet/android/blob/main/.github/skills/code-review/references/testing-rules.md)
- **Skill evaluation tool:** [vally](https://microsoft.github.io/vally/)
- **Repository:** [github.com/dotnet/android](https://github.com/dotnet/android)
