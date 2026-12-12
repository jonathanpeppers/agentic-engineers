# Agentic Engineers

Documents and links from our group, "Agentic Engineers", at Microsoft.

The [AI Review Monitoring page](https://agentic-engineers.net/ai-review-monitoring/) reports published native Copilot and hosted review submissions for `dotnet/aspnetcore` PRs merged into `main` during the report window and unmerged PRs with a discoverable hosted submission in that window. It groups PRs by additions plus deletions and reports observable responses through merge or the report cutoff. Open a nonzero count for links to its public GitHub records; the site does not copy comment text.

The Pages workflow generates aggregates from November 1, 2026 (UTC), through the latest completed UTC day with at least eight hours for search indexing. It does not use the one-off audit JSON. The page's repository selector lists the public repositories configured in `scripts/review-monitor.mjs`; only `dotnet/aspnetcore` is configured today. Add a repository and target branch to that list to include it. Hosted reviews are collected only for repositories with a configured workflow identity.

For a local preview with synthetic data, copy `scripts/fixtures/review-monitor.json` to `docs/_data/ai_review_monitor.json` and run `bundle exec jekyll serve` from `docs`.

> **Microsoft Employees:** You can also view the internal wiki page on how to join: [Agentic Engineers Wiki](https://dev.azure.com/devdiv/DevDiv/_wiki/wikis/DevDiv.wiki/50016/Agentic-Engineers)

## Dashboard data

The [fetch workflow](.github/workflows/fetch-prs.yml) counts `s/agent-*`,
`s/ai-agent-*`, and `s/autopilot-*` labels as MAUI reviewer use, for `dotnet/maui`
only. Scheduled runs refresh reviewer flags for saved PRs merged in the past 90 days.

To fix older data, run **Fetch PRs from Repos** in GitHub Actions with `month_year`
set to the merge month (for example, `2026-11`). This re-evaluates saved PRs as well
as adding missing PRs, and preserves detected Copilot authorship. Repeat for each
month needed. Large date ranges are split to avoid GitHub's 1,000-result search
limit.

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
* [dotnet/android — Code Review](https://github.com/dotnet/android/blob/main/.github/skills/code-review/SKILL.md) — code review for Android-specific repos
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
