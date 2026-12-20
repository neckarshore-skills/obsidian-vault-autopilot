# CLAUDE.md — Obsidian Vault Autopilot

## What This Repo Is

`obsidian-vault-autopilot` is an open-source Claude Code plugin that automates Obsidian vault management. It sorts inboxes, renames notes, checks quality, standardizes properties, and manages tags — so humans can focus on thinking, not organizing.

**Organization:** Neckarshore AI
**License:** MIT
**Status:** Public (v0.7.0)

## Plugin Structure

```
.claude-plugin/
  plugin.json              <- Manifest
skills/
  skill-name/
    SKILL.md               <- Main skill file
    BUNDLE.txt             <- Generated: the shared files this skill carries (issue #148)
    references/, scripts/  <- The skill's own files plus generated copies of the shared ones
hooks/
  hooks.json               <- PostToolUse frontmatter parse check (Write|Edit), scoped to the vault
references/                <- Shared reference docs (the source; skills carry copies)
scripts/
  skill-bundle.json        <- Which shared files each skill needs at run time
  sync-skill-bundles.js    <- --write copies them into the skill folders, --check is the CI drift gate
  verify-bundle.sh         <- Each skill runs its copy before the first write; stops if a file is missing
  vault-snapshot.js        <- Copies the vault outside itself before a run writes; no checked copy, no write. Node writers call snapshotBeforeWrite() in code
  check-frontmatter.js     <- Post-write parse check CLI (Node built-ins only)
  lib/frontmatter-check.js <- Checker, quoteValue(), assertWritable() for the Node writers
docs/
  philosophy.md            <- Product philosophy + design rules
logs/
  changelog.md             <- Release notes
  run-history.md           <- Skill execution log
```

**Every skill folder works on its own** (issue #148): `npx skills add` installs only `skills/<name>/`. Edit a shared file at the root, never its copy in a skill folder, then run `node scripts/sync-skill-bundles.js --write`. A skill that needs a new shared file gets it in `scripts/skill-bundle.json`. In a SKILL.md, a script is `${CLAUDE_SKILL_DIR}/scripts/...` and a reference is `references/...`; never `${CLAUDE_PLUGIN_ROOT}` or `../../`. `scripts/test-skill-bundles.sh` copies each folder alone and checks all of it.

## Skills (4 launch-scope + 7 in-development)

Launch-scope = Cycle-4 Gold-Run validated (see D19 in the internal decisions ledger). In-development beta skills live in the codebase but were not part of the launch-scope test matrix.

| # | Skill | Core Task | Status |
|---|-------|-----------|--------|
| 1 | inbox-sort | Move files from inbox to correct folders | stable (launch-scope) |
| 2 | note-rename | Rename poorly named files | stable (launch-scope) |
| 3 | property-enrich | Fill missing metadata fields | stable (launch-scope) |
| 4 | property-describe | Generate note descriptions | beta (launch-scope) |
| 5 | note-quality-check | Score notes, suggest deletions | beta (in development) |
| 6 | property-classify | Classify note status and type | beta (in development) |
| 7 | tag-manage | Audit + convention-compliance check + guided cleanup of existing tags (rename/merge/remove, rich vault report) | beta (in development) |
| 8 | tag-organize | Propose a nested tag hierarchy over existing tags (scored Implement/Decide/Ignore proposal note); apply nests behind a confirm gate | beta (in development) |
| 9 | ai-paste-cleanup | Clean AI-generated / pasted Markdown (citation markers, zero-width chars, wrapped headings, blank-line runs) with a dry-run diff + survival guard | beta (in development) |
| 10 | obsidian-bases-generator | Generate live `.base` dashboards from properties that already exist in the vault (property scan → coverage-gated proposal → validated Bases) | beta (in development) |
| 11 | skill-library-sync | Reconcile the vault's Skill Library against the skills that actually exist (own skills, installed plugins, configured source roots), read from named sources only; create/relocate/retire/rename behind a preview-and-confirm gate | beta (in development) |

## Quality Checklist per Skill

Before committing any skill, verify:

1. SKILL.md has valid YAML frontmatter (`name`, `description`)
2. Description starts with "Use when..." and includes 3+ trigger phrases
3. No hardcoded paths (use `${OBSIDIAN_VAULT_PATH}`)
4. Output format is specified (Core + Nahbereich + Report)
5. Quality checks are included in the skill
6. Skill is concise and focused — under 500 words for narrow-scope skills; launch-scope skills (inbox-sort, note-rename, property-enrich, property-describe) typically run 1300–3000 words to cover preflight + Source Hierarchy + Nahbereich + Report inline
7. All content is in English
8. No emoji in skill files

## SKILL.md Frontmatter

```yaml
---
name: skill-name-with-hyphens
description: Use when [specific triggering conditions]. Trigger phrases - "phrase 1", "phrase 2", "phrase 3".
---
```

## Naming Conventions

- **Skill names:** `[domain]-[action]` — noun first, then verb (kebab-case)
- **Directories and files:** kebab-case always
- **All content:** English

## Vault Path

```bash
export OBSIDIAN_VAULT_PATH="/path/to/your/vault"
```

No hardcoded paths in skills. No assumptions about vault location.

**Dev/Test vault:** Set up a local test vault for live testing and integration tests.

## Design Philosophy

Read `docs/philosophy.md` for the full product philosophy. Key principles:

1. **Core + Nahbereich + Report** — every skill does its job, fixes adjacent issues, reports everything else
2. **Quality over tokens** — thorough over cheap
3. **No vendor lock-in** — works on Markdown + YAML, not Obsidian APIs
4. **Opinionated defaults, configurable everything**

## Production Vault Safety Rules

> **Incident-backed (2026-04-09).** These rules exist because an agent scanned a production vault without permission. They are non-negotiable.

1. **Gate, not step.** Every transition from test vault to production vault is a **gate** — it requires an explicit user confirmation, regardless of how safe the operation appears. "Continue with production?" is mandatory. Blanket approvals for work blocks do NOT extend to environment switches.
2. **No filesystem discovery.** Never run `find ~`, `ls ~/`, `mdfind`, or any command that scans outside the configured `OBSIDIAN_VAULT_PATH`. You operate on the vault the user pointed you to — nothing else. If you need to know where other vaults are, **ask the user**.
3. **Read-only is not harmless.** Production vault access requires explicit user approval even for read-only operations (scans, counts, audits). Reading production data without permission is a trust violation, not a technical issue.
4. **Confirm before bulk operations.** Before touching more than 10 files in any vault (test or production), state: "I will [action] [N] files in [vault-name]. Confirm?" Wait for approval.
5. **Scope of approval.** A user saying "yes" to a plan approves that plan's scope. It does not approve switching environments, accessing new vaults, or expanding the file set beyond what was described.
6. **Pre-flight plugin state check.** Before any production vault run, verify plugin state with a single deterministic check: `grep -c obsidian-vault ~/.claude/plugins/installed_plugins.json`. Result = 0 means plugin is uninstalled (correct for direct-symlink mode). Result > 0 means an old plugin version is active — STOP and uninstall first. Never assert plugin state from partial file reads (`head`, `tail`). This rule exists because a `head -20` read missed an installed plugin entry on 2026-05-01, causing an incorrect "PLUGIN GONE" claim. Reports drift; greps don't.

## What NOT to Do

- Do not hardcode project names or vault paths
- Do not use emoji in skill files
- Do not skip the quality checklist
- Do not create flat skill files — always use subdirectories (`skills/name/SKILL.md`)
- Do not duplicate Obsidian syntax reference (that's kepano/obsidian-skills)
- **Do not access any vault not explicitly provided by the user** (see Production Vault Safety Rules)

## Token Efficiency

- Do not re-read files already read in the current session
- Make multiple tool calls in parallel when independent
- Chain git commands: `git add ... && git commit ... && git push`
