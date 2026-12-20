# Obsidian Vault Autopilot

AI-powered vault automation for Obsidian × Claude Code. Sorts your inbox,
renames your notes, enriches your frontmatter — so you can focus on finding,
collecting, and thinking instead of filing.

Build your Second Brain rapidly. Let the Autopilot handle the tedious stuff.

[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)

## Data Handling

**At a glance:** the plugin code itself makes no network calls
(verifiable with `grep`). Skill execution happens inside Claude
Code, which sends note content to Anthropic's API to generate skill
output — subject to [Anthropic's Privacy Policy](https://www.anthropic.com/privacy).
For privacy-sensitive vaults, read [SECURITY.md § Data Handling](SECURITY.md#data-handling)
in full before processing sensitive content.

## What This Does

**Eleven skills** manage your vault automatically: four launch-scope skills validated to Gold-Run coverage (three stable, `property-describe` still beta), plus seven more shipped in beta and usable today.

> **New in v0.7.0:** every writing run first takes a checked snapshot of the vault (without `.git`, `node_modules` and files behind symlinks), outside the vault, and writes nothing without it ([where it lies and how to bring notes back](docs/backup-and-recovery.md#the-snapshot-each-run-takes)).
>
> **New in v0.6.0 (safety release):** every free-text value a skill writes (titles, descriptions) is single-quoted, and written notes are checked: by a plugin hook for Claude's Write/Edit, in code before the write for OVA's own scripts, and by a SKILL.md instruction (not a mechanism) for other script writes. If you ran `property-enrich` or `property-describe` before, check your vault (command in the [v0.6.0 release notes](CHANGELOG.md)). `note-quality-check` shows a note's content before anything goes to the trash; `skill-library-sync` no longer walks the vault root or retires live skills.

### Launch-scope skills (Gold-Run validated)

| # | Skill | What it does | Status |
|---|-------|-------------|--------|
| 1 | **inbox-sort** | Moves notes from inbox root into existing subfolders based on content | ✅ stable |
| 2 | **note-rename** | Renames poorly named files and updates all backlinks | ✅ stable |
| 3 | **property-enrich** | Fills missing metadata (`title`, `created`, `modified`) and finalizes frontmatter into a canonical, readable order (`title` first … `tags` last); `modified` carries a `HH:MM` timestamp | ✅ stable |
| 4 | **property-describe** | Generates concise `description` frontmatter from note content | 🧪 beta |

The **🧪 beta** skill is usable today with caveats — behavior may still change before v1.0. All four launch-scope skills have been validated across multiple vault topologies (macOS native, Windows clone, PowerShell clone, robocopy clone).

### Also available — beta (shipped & usable today)

Seven more skills ship in the codebase and run today. They have not yet been validated at the same Gold-Run coverage as the launch-scope skills, so behavior may still change before v1.0 — but they are real, installed, and usable now.

| # | Skill | What it does | Status |
|---|-------|-------------|--------|
| 1 | **tag-manage** | Audits existing tags; scores against PascalCase convention (severity-classified); renames, merges, and removes duplicates / case variants / convention violations behind a preview-and-confirm gate with a rich vault-written report | 🧪 beta (shipped v0.2.1) |
| 2 | **tag-organize** | Organizes flat tags into a nested hierarchy — AI-proposed parent/child families over existing tags, scored and split into Implement / Decide / Ignore (with per-family note-counts) in a browsable proposal note so you triage by confidence and impact, applied behind a confirm gate (Slice 1: structure only, no auto-tagging yet) | 🧪 beta (shipped v0.3.0) |
| 3 | **skill-library-sync** | Reconciles a vault's Skill Library against the skills that actually exist — your own skills, installed plugins, and configured source repositories, read from named sources only. Creates notes for new skills, relocates moved ones, retires (never deletes) vanished ones, and renames notes that gained a second origin, behind a preview-and-confirm gate | 🧪 beta (shipped v0.4.0) |
| 4 | ai-paste-cleanup | Cleans AI-generated / pasted Markdown — strips citation markers, zero-width and non-breaking characters, bold/italic-wrapped headings, and blank-line runs; dry-run diff + a survival guard that protects links, checkboxes, and emoji | 🧪 beta |
| 5 | note-quality-check | Scores notes by quality, recommends what to keep or delete | 🧪 beta |
| 6 | property-classify | Sets lifecycle `status` and `type` properties automatically | 🧪 beta |
| 7 | obsidian-bases-generator | Generates live `.base` dashboards from the properties that already exist in your vault — scans real property coverage first, then writes validated Bases you can open in Obsidian; never invents a property | 🧪 beta |

> **Tag hierarchy:** `tag-manage` can also nest flat tags under a parent you declare (`#daytrading` → `#Investing/DayTrading`). See the [Tag Hierarchy guide](docs/tag-hierarchy.md).

Each skill follows the **Core + Nahbereich (adjacent fixes) + Report** principle: do the job,
fix adjacent issues, and report everything else.

## What This Does NOT Do

This is not a syntax reference. It does not teach agents what Obsidian Markdown looks like.
This is not a diagram generator. It does not create Excalidraw or Mermaid visualizations.

It automates your vault. Nobody else does that.

## On the Roadmap

One capability is designed but not yet active:

| # | Skill | What it will do | Target |
|---|-------|----------------|--------|
| 1 | tag-organize (auto-tag) | Fills under-tagged notes with tags from their content, behind a closed + gated-new vocabulary and a per-tag approval surface (tag-organize Slice 2) | v0.4.x (planned) |

Want to help shape it? **[Open an issue](https://github.com/neckarshore-skills/obsidian-vault-autopilot/issues)** with your use case.

## Safety

> **This plugin performs destructive file operations on your Obsidian vault.** It moves files, renames files, changes frontmatter, and soft-deletes files to `_trash/`. There is no undo button. Every writing run first takes a snapshot of the vault that you can copy notes back from, on the same machine. Read this section before your first run.

### No Backup, No Mercy

Before you run any skill, you need a backup you can restore from. Not "I have Obsidian Sync" (Sync is not a backup). Not "I have iCloud" (iCloud is not a backup for this purpose). A real, restorable backup: Time Machine, rsync snapshot, Git commit, or a vault copy on another disk. See [Backup and Recovery](docs/backup-and-recovery.md).

### Before Your First Run

1. **[Back up your vault](docs/backup-and-recovery.md)** — a real, restorable backup, not a sync service.
2. **[Clone your vault](docs/cloning-guide.md)** and run skills on the clone first. The clone method matters — `cp -R` resets birthtimes; Finder and `ditto -V` preserve them on APFS. **On Windows**, File Explorer copy silently drops files at long paths — use `robocopy` instead. See the [Cloning Guide](docs/cloning-guide.md) and [Windows Considerations](docs/windows-considerations.md) for details.
3. **[Check your metadata](docs/metadata-requirements.md)** — skills depend on YAML `created` fields. Low coverage? Run `property-enrich` first.
4. **[Read the Birthday Bug](docs/incident-birthday-bug.md)** — we damaged our own vault early in development. If the plugin ever damages yours, we want you to see how we learned.
5. **Start small** — pick a single folder, not your whole vault. Run `--preview` before any real execution.

New to this plugin? Follow the **[Getting Started](docs/getting-started.md)** guide for a step-by-step first run.

### How Your Data Stays Safe

| # | Feature | What it does |
|---|---------|-------------|
| 1 | **Soft-delete** | Removed files go to `_trash/` with recovery metadata (`trash_source`, `trash_origin`). Nothing is permanently deleted by a skill. |
| 2 | **Preview + Confirm** | Every destructive action shows what will change and waits for your approval. `--preview` is also available as a standalone mode. |
| 3 | **Cooldown** | Files newer than 3 days (configurable) are protected from automation. Gives you time to notice new notes before automation touches them. |
| 4 | **Skill Log** | Every action is logged with timestamp, skill name, and what changed — in the note frontmatter and in `logs/run-history.md`. |
| 5 | **Secret Detection** | Files containing API keys, recovery phrases, or financial data are detected. `inbox-sort` flags them in the report for your review; `note-rename` moves them to `_secret/` automatically. In either case, they are never silently sorted into normal categories. |
| 6 | **Stay in the vault** | Skills judge your notes from the vault alone. A call that leaves the vault (GitHub, the web, other connected services) needs your yes to that exact call first; otherwise the signal is reported as unmeasured. See [`references/stay-in-the-vault.md`](references/stay-in-the-vault.md). |
| 7 | **Snapshot before writing** | Before its first write, every run copies the vault to a folder outside it and checks the copy; without a checked copy it writes nothing. Not in it: `.git` and `node_modules` at the top level, and files behind symlinks. It is a rollback point on the same machine, not a backup. See [Backup and Recovery](docs/backup-and-recovery.md#the-snapshot-each-run-takes). |

### Known Limitations

- **Install as a Claude Code plugin.** Each skill folder carries its own references and scripts and checks them before its first write, so a skill installed alone (for example with `npx skills add`) stops instead of writing unsafely. The frontmatter hook (`hooks/hooks.json`) comes only with the plugin install; elsewhere the skill's own post-write parse check is the only check. OVA is not listed on skills.sh yet.

- **Fresh clones confuse cooldown.** A vault cloned with `cp -R`, Windows Explorer, `git clone`, or a GitHub ZIP download has fresh birthtimes on every file. Without YAML `created` coverage, cooldown will protect everything and skills will no-op. Run `property-enrich` first. Finder and `ditto -V` on macOS preserve birthtimes. See [Cloning Guide](docs/cloning-guide.md).
- **Obsidian Sync + clone-in-neighbor-folder is dangerous.** If Sync is active and you clone into a folder Sync can see, operations on the clone may propagate back. Always disable Sync on the clone first.
- **Windows long path limit (MAX_PATH 260) silently hides files.** On Windows without long path support enabled, files at paths exceeding 260 characters are invisible to PowerShell enumeration and to Vault Autopilot skills. Deep PARA folder structures cross 260 characters routinely. Enable long path support in the registry before running any skill. File Explorer / `Copy-Item` cloning also drops these files silently — use `robocopy` instead. The launch-scope skills (`note-rename`, `inbox-sort`, `property-enrich`, `property-describe`) detect this at startup and refuse to run if Long Path support is missing — they will not silently process a partial vault. Full procedure in [Windows Considerations](docs/windows-considerations.md).

### Disclaimer

This software performs destructive file operations on your Obsidian vault. There is no warranty, express or implied.

By running any skill, you confirm that:

1. You are responsible for maintaining backups of your vault.
2. You have read the [Cloning Guide](docs/cloning-guide.md) and will test on a clone first.
3. You accept that destructive automation on your own files is your decision and your responsibility.

See the [MIT License](LICENSE) for full warranty and liability terms.

For security issues, see [SECURITY.md](SECURITY.md). For contribution guidelines,
see [CONTRIBUTING.md](CONTRIBUTING.md). For community guidelines, see
[CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md).

## Installation

### Claude Code (recommended)

Add the marketplace:

```bash
/plugin marketplace add neckarshore-skills/neckarshore-plugins
```

Then install the plugin:

```bash
/plugin install obsidian-vault-autopilot@neckarshore-ai
```

> **Note:** Run each command as a separate Claude Code input. Pasting both lines as one input causes Claude Code to treat the entire string as the marketplace source and the clone falls back to SSH.

### Updating

Plugins do not update themselves. After a new release, refresh the marketplace in a terminal:

```bash
claude plugin marketplace update neckarshore-ai
```

Then update the plugin:

```bash
claude plugin update obsidian-vault-autopilot@neckarshore-ai
```

Restart your Claude Code sessions afterwards; a running session keeps the old version.

### Inside Obsidian (Claudian)

The [Claudian](https://github.com/YishenTu/claudian) plugin runs Claude Code inside Obsidian, and the skills work there. Tested 2026-12-10: the skills appear under `/`, and a preview-only run changed no file. Two ways to load them:

1. **Your user plugins** (Claudian's default, setting "Load user Claude Code settings" on): install as above and the skills are there. This also applies your user-level permission rules inside Obsidian.
2. **Per vault** (that setting off): put this into `.claude/settings.json` in the vault folder:

```json
{
  "extraKnownMarketplaces": {
    "neckarshore-ai": {
      "source": { "source": "github", "repo": "neckarshore-skills/neckarshore-plugins" }
    }
  },
  "enabledPlugins": { "obsidian-vault-autopilot@neckarshore-ai": true }
}
```

If Claudian shows "Model unavailable", see its [troubleshooting guide](https://github.com/YishenTu/claudian/blob/main/docs/troubleshooting.md). Slow session-start hooks in your user settings can exceed its 30-second startup check.

### Manual

Clone the marketplace repo and register it as a local marketplace:

```bash
git clone https://github.com/neckarshore-skills/neckarshore-plugins.git \
  ~/.claude/plugins/neckarshore-plugins
```

Then in Claude Code, add the marketplace:

```bash
/plugin marketplace add ~/.claude/plugins/neckarshore-plugins
```

And install the plugin:

```bash
/plugin install obsidian-vault-autopilot@neckarshore-ai
```

### Prerequisites

- [Claude Code](https://claude.ai/code) with plugin support
- [Node.js](https://nodejs.org) 18 or newer — the skills that write notes check every written note with it, and stop before writing if it is missing
- An Obsidian vault (any structure, any size)
- Set your vault path:
  ```bash
  export OBSIDIAN_VAULT_PATH="/path/to/your/vault"
  ```

## Design Philosophy

Every skill ships with **opinionated defaults** that work out of the box.
New user? Install, set your vault path, go. Your inbox gets sorted, files get renamed,
properties get standardized.

Every default is **configurable**. Different vaults have different conventions.
See each skill's Parameters section for available options.

Skills work on **Markdown and YAML frontmatter** — not on Obsidian APIs.
Move your vault to another Markdown tool tomorrow. These skills still work.

## Testing & Validation

Every launch-scope skill went through **multipass testing** before shipping — synthetic test vaults first, then real-vault clones, then a full production-scale run, each pass looking specifically for new regressions rather than a fixed pass/fail script.

**Cycle 4 (final pre-launch validation, 4 Gold Runs × 4 skills = 16 cells):** 100% effective — 0 new Class-A (data-loss-class) regressions across all 16 cells. The final production-scale run (GR-4, ~1,300 real notes) enriched 312 notes, renamed 10 files, sorted 127 inbox files, and generated 8 descriptions — 0 Class-A findings.

**v0.3.0 live UAT** (real vault, 1,244 notes): 733 property reorders applied, 0 violations, 328 notes modified, 12 titles fixed, 0 data loss.

**Automated test suite** (this repo, run continuously in CI): 447 unit-test assertions (`node --test`) plus 11 shell-based validation suites covering cross-platform edge cases (Windows trailing-dot folders, clone-integrity, YAML sanity, recipe conformance) — all green, 0 failures.

### Estate test-scope stats

This repo is a **producer** for the neckarshore.ai estate test-count. On every `push:main`, CI counts the gated `node --test` assertions (the 447 above) from node's own TAP reporter — never grep — and publishes a contract-valid `stats.json` to the dedicated [`stats-data`](../../tree/stats-data/stats.json) branch: a single-file data branch, **not** `main`. `main` is a protected branch (a bot cannot push to it without weakening its protection), so the machine artifact lives on its own unprotected branch instead. The 11 pure-bash validation suites are also CI-gated but emit one pass/fail per script rather than a per-assertion count, so they are not folded into the machine per-test total. The neckarshore.ai aggregator fetches the file via `contents/stats.json?ref=stats-data`. Contract: [`stats-json-contract.md`](https://github.com/neckarshore-ai/neckarshore-planning/blob/main/docs/reference/stats-json-contract.md).

## Contributing

Found a bug? Have a skill idea? **[Open an issue](https://github.com/neckarshore-skills/obsidian-vault-autopilot/issues)** — that's how we track and prioritize all work. New skill proposals start as issues, not pull requests.

See [CONTRIBUTING.md](CONTRIBUTING.md) for full guidelines.

## License

MIT — see [LICENSE](LICENSE) for details.

---

Built by [Neckarshore AI](https://neckarshore.ai)
