# Agentic Engineers

Documents and links from our group, "Agentic Engineers", at Microsoft.

The [PR Dashboard](https://agentic-engineers.net/dashboard/) includes review rounds below Monthly Totals. It counts distinct commits reviewed by native Copilot on PRs merged into `main` for `dotnet/aspnetcore` and `dotnet/maui`. Use **Filter by Repo** to select a repository; **All Repos** shows the measured repositories separately. Month and author filters do not apply to review rounds.

The existing **Fetch PRs from Repos** workflow appends completed UTC merge weeks on its normal schedule, or on a default-branch manual run with no month/year override. Collection waits at least eight hours after week close for GitHub search indexing.

To collect a standalone range locally, run the collector from the repo root with Node.js and authenticated GitHub CLI access to GitHub.com. Pass a UTC Monday start and an exclusive UTC Monday end:

```sh
node scripts/collect-convergence.mjs 2026-11-16 2026-11-30
```

Use `--write docs/_data/convergence.json` before the dates to replace the snapshot atomically after schema and week coverage checks. The collector publishes weekly aggregate counts only, including merged PRs with no observed rounds. To add a public repository, add its repository and target branch to `repositories` in the collector, then regenerate the snapshot for the full existing date range.

> **Microsoft Employees:** You can also view the internal wiki page on how to join: [Agentic Engineers Wiki](https://dev.azure.com/devdiv/DevDiv/_wiki/wikis/DevDiv.wiki/50016/Agentic-Engineers)

## Agent Frameworks

* [Microsoft Agent Framework](https://github.com/microsoft/agent-framework) — Microsoft's framework for building AI agents
* [Model Context Protocol — C# SDK](https://github.com/modelcontextprotocol/csharp-sdk) — official C# SDK for building MCP servers and clients, maintained with Microsoft
* [.NET Extensions](https://github.com/dotnet/extensions) — includes AI/Copilot integration points

## Skills & Plugins

* [Anthropic's Skills](https://github.com/anthropics/skills) — public repository of agent skills for Claude Code
  * [`skill-creator` skill](https://github.com/anthropics/skills/tree/main/skills/skill-creator) — a skill that helps you create, test, and optimize new skills
* [Anthropic Claude Plugins (official)](https://github.com/anthropics/claude-plugins-official) — Anthropic-managed directory of high-quality Claude Code plugins
* [.NET Skills](https://github.com/dotnet/skills) — skills to assist AI coding agents with .NET and C#
* [.NET Arcade Skills](https://github.com/dotnet/arcade-skills) — reusable AI skills, plugins, and agents for dotnet product repos
* [Larry's Agent Plugins](https://github.com/lewing/agent-plugins) — curated agent skills marketplace
* [Stéphane's MAUI Copilot Plugins](https://github.com/StephaneDelcroix/maui-copilot-plugins) — includes a .NET MAUI Appium skill

### Example SKILL.md Files

* [dotnet/runtime — Code Review](https://github.com/dotnet/runtime/blob/main/.github/skills/code-review/SKILL.md) — review code changes for correctness, performance, and project conventions
* [dotnet/android — AzDO Build Investigator](https://github.com/dotnet/android/blob/main/.github/skills/azdo-build-investigator/SKILL.md) — analyze Azure DevOps CI build failures
* [dotnet/android — Android Reviewer](https://github.com/dotnet/android/blob/main/.github/skills/android-reviewer/SKILL.md) — code review for Android-specific repos
* [dotnet/maui — PR Build Status](https://github.com/dotnet/maui/blob/main/.github/skills/pr-build-status/SKILL.md) — PR build status and CI context for MAUI
* [mono/SkiaSharp — API Docs](https://github.com/mono/SkiaSharp/blob/main/.github/skills/api-docs/SKILL.md) — generate and validate API documentation

## MCP Servers & AI Tooling

* [.NET Microsoft AI Tools](https://github.com/dotnet-microsoft/ai-tools) — AI tooling for .NET developers
* [Helix MCP](https://github.com/lewing/helix.mcp) — Helix CLI + MCP server
* [Maestro MCP](https://github.com/lewing/maestro.mcp) — Maestro + MCP server

## Projects & Demos

* [Agentic Engineers](https://github.com/jonathanpeppers/agentic-engineers) — this repo
* [Vibe Coding a Mock Steam Client in WPF](https://github.com/jonathanpeppers/vibe-wpf) — a Steam-like UI built entirely via vibe coding with Copilot
  * [Recording on YouTube](https://youtu.be/SaJI6dkdwlE)
* [Vibe Coding a Mock Steam Client in MAUI](https://github.com/emaf/MauiSteamApp/tree/main) — same concept as above but using .NET MAUI
* [dotnet-replay](https://github.com/lewing/dotnet-replay) — interactive transcript viewer for Copilot CLI sessions
* [Karpathy's AutoResearch](https://github.com/karpathy/autoresearch) — AI agents running research on single-GPU training automatically
