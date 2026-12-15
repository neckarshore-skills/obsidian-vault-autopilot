# OVA strategy and roadmap 2026

Decided 2026-12-09. This document sets the direction for Obsidian Vault Autopilot (OVA) from December 2026 into 2027: where the market stands, what OVA is and is not, how it ships, and in which order the work happens. Security fixes come first, then the first release, then the launch, then new skills.

Decision labels (D1 to D7) refer to the maintainer decisions taken on 2026-12-09.

## 1. Market at the end of 2026

### Evidenced (a source says it, with date; "measured" means checked today by command)

| # | Claim | Source, date |
|---|---|---|
| 1 | Notion moved from AI to agents: 3.0, then a skills library with download into Claude Code/Cursor in 3.7, then MCP plus a Skills API in 3.8 | [notion.com/releases](https://www.notion.com/releases), 2025-09-18 to 2026-10-13 |
| 2 | Mem shuts down: read-only from 2026-12-18, closed 2027-01-15 (secondary source only) | [unite.ai](https://unite.ai/mem-announces-ai-note-taking-shutdown-and-pauses-customer-billing), 2026-11 |
| 3 | NotebookLM became "Gemini Notebook" with agent features | [blog.google](https://blog.google/innovation-and-ai/products/gemini-notebook/notebooklm-gemini-notebook/), 2026-07-16 |
| 4 | Capacities and Heptabase expose MCP and CLI; Anytype announces "Anytwo" with real Markdown | capacities.io release-62/-69, date unknown; [thurrott](https://www.thurrott.com/cloud/341552/anytype-announces-next-generation-anytwo-platform), 2026-09-11 |
| 5 | Obsidian shipped Bases in 1.9 (2025), the CLI in 1.12.0, and Headless `ob` as an open beta | [changelog 1.12.0](https://obsidian.md/changelog/2026-02-10-desktop-v1.12.0/), 2026-02-10; [help/headless](https://obsidian.md/help/headless), date unknown |
| 6 | Obsidian core now does some care work: "Move to…" in the Tags view (1.16.0), on-device "Generate Title" (1.16.1 mobile) | [obsidian.md/changelog](https://obsidian.md/changelog/), 2026-12-02 / 2026-12-09, measured |
| 7 | Karpathy's "LLM Wiki": raw sources, a wiki the LLM writes, a schema file, `index.md` + `log.md`, and a periodic "lint" pass. Index-first works up to hundreds of pages. | [gist](https://gist.github.com/karpathy/442a6bf555914893e9891c11519de94f), 2026-04-04 |
| 8 | The Claude Code lead: agentic search beats RAG with a vector DB, because indexes go stale | [Pragmatic Engineer](https://newsletter.pragmaticengineer.com/p/building-claude-code-with-boris-cherny), date unknown |
| 9 | A schema file (CLAUDE.md) with required frontmatter makes a vault queryable; CLAUDE.md drifts after renames | [kennethreitz.org](https://kennethreitz.org/essays/2026-03-06-obsidian_vaults_and_claude_code), 2026-03-06; [codemeetai](https://codemeetai.substack.com/p/how-to-build-a-second-brain-with), 2026 |
| 10 | Obsidian plugins: over 8,000 in October; 11,449 today | [obsidian.md/blog](https://obsidian.md/blog/2026-obsidian-october/), 2026-10-01; `community-plugins.json`, measured |
| 11 | Stars, measured: obsidianmd/obsidian-skills 57,633 (format and tool skills, no vault care); claude-obsidian 17,055 (LLM-Wiki builder); claudian 16,240; obsidian-second-brain 5,625; OVA 3 | `gh api`, 2026-12-09 |
| 12 | Downloads, measured: Copilot 4.35M, Claudian 2.94M (Claude Code inside Obsidian), Linter 1.34M, Smart Connections 1.29M, Tag Wrangler 1.18M, Janitor 67K, Note Companion 45K, AI taggers 15 to 18K | `community-plugin-stats.json`, 2026-12-09 |
| 13 | Stale-note plugins: Patina, Note Decay, Note Aging, Vault Triage, PARA Review. All interactive and single-purpose | community.obsidian.md, undated |
| 14 | Directory rules, measured in the docs: the plugin id must not contain "obsidian"; a release must include `main.js`; no telemetry; no self-install; network use and access outside the vault must be disclosed; trademark rule; automated review per version since 2026-05-12 | [Submit your plugin](https://github.com/obsidianmd/obsidian-developer-docs/blob/main/en/Plugins/Releasing/Submit%20your%20plugin.md), 2026-08-07; [Developer policies](https://github.com/obsidianmd/obsidian-developer-docs/blob/main/en/Community%20directory/Developer%20policies.md); [blog](https://obsidian.md/blog/future-of-plugins/), 2026-05-12 |
| 15 | Agent Skills is an open standard; skills.sh shows 466.5K installs of obsidian-skills | [agentskills.io](https://agentskills.io/); [skills.sh](https://www.skills.sh/kepano/obsidian-skills), fetched 2026-12-09 |
| 16 | Claude surfaces. Claude Code runs plugin scripts locally. Cowork loads skills and hooks; whether it runs skill scripts is not documented (the documented route is a local MCP server). claude.ai Chat loads skills, but not scripts and not local folders. One Anthropic directory listing reaches all three (paid plan, public repo, automated check per version). | [platform support](https://claude.com/docs/plugins/platform-support.md); [Cowork plugins](https://claude.com/docs/cowork/guide/plugins.md); [directory publish](https://claude.com/docs/directory/publish.md) |

### Inferred

1. The renewed Obsidian hype is agent-driven: local Markdown is the native format of coding agents.
2. "The Obsidian plugins are rudimentary" does **not** hold for deterministic hygiene (Linter and Tag Wrangler each have over 1.1M downloads). It holds only for safety-gated maintenance across many notes, driven by AI judgement.
3. **The real competitor is "just ask Claude".** Anyone with Claude Code on the vault can have it tidied up without knowing OVA. OVA's differentiator is therefore the safety gates, not the feature list.
4. Correct agent retrieval needs current frontmatter plus an index or schema file kept in sync. That is maintenance work.

## 2. Strategy

**Positioning (D1):** safety-gated aftercare for vaults that agents read and write. Preview, confirm, soft-delete to `_trash/` instead of deleting for good (the one documented exception: files of 0 bytes, which have no content to lose), and a change log per note. **This goes in the README's first sentence, not into a feature list.**

**For whom:** Obsidian users who run Claude Code or Cowork on a vault of several hundred notes or more. This is a niche, and reach expectations follow from that.

**Explicitly not:**
- capture
- teaching the Obsidian format
- embeddings or RAG
- writing notes
- Sync or Publish
- an in-app plugin before 2027

**Decisions:**
- **D2:** tag-suggest becomes its own skill and shares its code with tag-manage. tag-manage keeps "Never invents tags".
- **D3:** a new `vault-index` skill (indexes, drift of the schema file, orphans, dead links). note-quality-check grows into the lint pass and shows content and reason before anything goes to trash.
- **D5:** the Obsidian directory plugin waits for 2027. Test Claudian first.
- **obsidian-bases-generator** stays, narrowed to dashboards built from the vault's measured properties. The syntax is obsidian-skills' job.

## 3. Technical strategy

1. **Distribution, from the repo:**
   - Claude Code via the plugin marketplace: primary.
   - skills.sh / `npx skills`.
   - Cowork after a measured test run. 4 of 11 skills ship Node/Python scripts. The MCP wrapper is estimated only after the measurement and can grow from M to L.
   - claude.ai Chat cannot reach a local vault, so "claude.ai" in practice means Cowork.
   - The Anthropic directory after a stable release.
2. **Versioning:**
   - semver in plugin.json
   - a git tag plus a GitHub Release from the CHANGELOG
   - `claude plugin validate --strict` in CI
3. **Testing:**
   - test-first per item, with a probe line in the PR
   - a post-write parse check, enforced by hook where possible (see roadmap item 1b)
   - a second fixture vault with a foreign structure
4. **Fit for strangers:**
   - remove the 6 references to the author's own vault structure
   - zero-config first run
   - getting-started re-tested as a newcomer

## 4. Roadmap

| # | Item | Effort | When |
|---|---|---|---|
| 1 | Quote every free-text string value a skill writes (title, description and similar), centrally in the YAML edit recipes: single quotes, apostrophes doubled. Typed values keep their type: dates, numbers (for example the `counts.*` in findings files), booleans and lists are not quoted. Plus a post-write parse check for **detection and recovery**: the skill keeps a copy of the note's original content before each write, and if the written note no longer parses, it restores that copy and reports the note. Fixture tests for colon, leading `*`, apostrophe and the typed values | S to M | before year end |
| 1b | Ship the parse check as a plugin hook: `hooks/hooks.json`, PostToolUse, matcher `Write\|Edit`, the script `${CLAUDE_PLUGIN_ROOT}/…`. Per the [hooks docs](https://code.claude.com/docs/en/hooks.md): the hook merges into **every** session where OVA is enabled. So the script scopes itself: it checks a `.md` file only if it lies inside `$OBSIDIAN_VAULT_PATH` or, when that variable is unset (skills then ask the user for the vault), inside a folder that has an `.obsidian` directory above it. Anything else means exit 0 immediately. Exit 2 shows stderr to Claude, but the write has already happened. The hook reports; it does not undo, and the skill then restores. **Not covered:** writes by OVA's own Node scripts through Bash (tag-manage, ai-paste-cleanup, skill-library-sync). Those get the same check in their write function, enforced in code (enforced on that path). The `file_path` field and the `if` filter for Write are verified by a probe in the build. Cowork: whether plugin hooks load there is unconfirmed, so the SKILL.md call stays as the fallback (not enforced). **Runtime:** the hook and the check use only Node built-ins, as OVA's Node scripts already do (measured: only `node:fs`, `node:path`, `node:os`, `node:child_process`; no package.json). The Python script of obsidian-bases-generator needs PyYAML, which is exactly why the hook must not. npm packages and PyYAML are ruled out for the hook, so either a vendored parser or a strict checker for the known defect classes. Whether Node is guaranteed with the native Claude Code installer is unmeasured, and a probe on a clean machine proves it in the build. **Neither the variable nor an `.obsidian` folder found:** exit 0 without any check plus a one-time notice; never a check across all `.md` files on the disk | S to M | before year end |
| 2 | Repair the notes OVA itself broke. As an option, behind its own gate, offer the same repair for the other invalid notes | S | before year end |
| 3 | Close the quoted-key gap in the recipes | S | before year end |
| 4 | Fix issues #93, #99, #129 | M | before year end |
| 5 | note-quality-check: content and reason before trash, no blanket "all T" | S | before year end |
| 6 | Docs: remove aliases, parent, source and priority; fix the ROADMAP drift (it says v0.2.0, the plugin is 0.5.0); remove own-vault references | S | before year end |
| 7 | **v0.6.0 Safety Release.** Release notes with a one-line detection command and a repair hint for anyone who ran property-enrich or property-describe (133 unique cloners in 14 days, CI included; this says nothing about actual use) | S | before year end |
| 8 | Claudian test (D5); skills.sh listing. That listing is in effect a quiet soft launch, so installs are counted from the listing date as the baseline for item 10 | S | before year end |
| 9 | **Launch in calendar week 2 or 3 of January**, with the Lessons Learned piece (D6): LinkedIn, the Obsidian forum's "Share & showcase", skills.sh. Reddit only after checking its rules. Content: our own finding (invalid frontmatter found, our own defects named openly and fixed), a GIF of preview and confirm, a one-line install | S to M | Jan 2027 |
| 10 | **Success criterion for the launch:** skills.sh installs (counted from the listing), stars, issues from strangers, measured 30 days after launch. **The threshold is set before the launch**, together with the approval of the launch date. Below the threshold, re-prioritise Q1 | S | threshold Jan, measured Feb 2027 |
| 11 | tag-suggest | M | Q1 2027 |
| 12 | vault-index | M to L | Q1 2027 |
| 13 | note-quality-check becomes the lint pass | M | Q1 2027 |
| 14 | Pass for strangers with a foreign fixture vault | M | Q1 2027 |
| 15 | Cowork measurement, then the Anthropic directory | measure first | Q1 2027 |
| 16 | Decide on an Obsidian directory plugin | L | 2027 |

> **Decided 2026-12-15 (Founder, question tool):** launch on **Tuesday 2027-01-19** (calendar week 3). Threshold, measured on 2027-02-18: at least **25 skills.sh installs** (counted from the listing), **15 new GitHub stars** (3 on 2026-12-15), **2 issues opened by people outside Neckarshore**. Missing two of the three means Q1 is re-prioritised. The figures are estimates; no baseline existed.

**Before year end (about three weeks, not measured against the maintainer's calendar):** the core is items 1, 1b, 2, 3, 4 and 7, all of them security or the release that ships it. Items 1, 1b and 4 are each closer to M than to S. If the gates slip, items 5, 6 and 8 slip first. The launch moves to January: a launch between the holidays reaches little, while the release protects existing users and therefore comes first.

## 5. Lessons Learned 2026 (public phrasing)

1. **Build and ship belong together.** OVA was created in the week the LLM Wiki went viral (0.1.0 on 2026-04-01, gist on 2026-04-04) and went through the whole year without a release or marketing. Result: 3 stars, against 17,055 for claude-obsidian, a comparable single-developer project that rode the wave.
2. **"Hardened" is not "tested".** After two regex bugs came the YAML hardening (0.1.2, 2026-04-27). A quoting defect still got through and sat unnoticed in notes for 7 months. The lesson: a check whose invocation nobody enforces does not count as a mechanism.
3. **One source per skill.** Copies of the same skills under old names in other places collide and age silently.
4. **Measure first, then rebuild.** Before reworking anything, check whether the successor already exists.
5. **Distribution needs releases.** Without a tag, installs silently fall behind.
6. **What held all year:** no note with content was ever deleted for good (only 0-byte files are removed outright), preview and confirm, the change log per note. That log is what made today's defect traceable to a single run.
