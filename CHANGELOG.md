# Changelog

All notable, user-facing changes to Obsidian Vault Autopilot are documented here.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html)
(pre-1.0 — minor versions may include user-visible behavior changes).

For implementation detail and internal release notes, see [`logs/changelog.md`](logs/changelog.md).

## [Unreleased]

## [0.7.0] — 2026-12-20

### Added

- **Every writing run first takes a snapshot of the vault.** Before its first write, a skill copies the whole vault to a folder outside it and checks the copy against the vault: every path and size, and the bytes of every text file. Without a checked copy it writes nothing. On a Mac with APFS a snapshot of a 1 GB vault takes about 10 MB; elsewhere it takes the full size of the vault. The ten newest stay, and everything younger than seven days. Where it lies, how to bring a note back and how to move the folder (`OVA_SNAPSHOT_DIR`): [Backup and Recovery](docs/backup-and-recovery.md#the-snapshot-each-run-takes). It is on the same machine as the vault, so it does not replace your backup. The scripts of `ai-paste-cleanup`, `tag-manage`, `tag-organize` and `skill-library-sync` take it in code; in the other skills Claude follows the instruction in the SKILL.md, and no mechanism enforces it there. The Linux and Windows copy path is tested only on macOS.

## [0.6.1] — 2026-12-15

Update with `claude plugin marketplace update neckarshore-ai`, then `claude plugin update obsidian-vault-autopilot@neckarshore-ai`, and restart Claude Code. Without the new version number, `update` reports 0.6.0 as current and keeps the older files.

### Added

- **Skills stay in the vault** (#146). Every skill now judges notes from the vault alone; a call that leaves the vault (`gh`, git remote operations, `curl`, web, other MCP servers) needs the user's yes to that exact call, otherwise the signal is reported as unmeasured. Found live: note-quality-check called `gh` on another repository to judge whether a note was obsolete, with nobody asked under an auto-approving permission mode. `scripts/test-stay-in-the-vault.sh` holds every SKILL.md to the rule.
- README: how to update the plugin, and how to use the skills inside Obsidian via Claudian.
- **Every skill folder works on its own** (#148). `npx skills add` installs only a skill's folder, so the shared references and scripts (parse check, birthtime restore, clone pre-flight) were missing there. Each skill now carries generated copies, listed in its `BUNDLE.txt`, and runs `scripts/verify-bundle.sh` before its first write; it stops if a file is missing. Paths in the skills point inside the skill's own folder (`${CLAUDE_SKILL_DIR}`), and tag-organize carries the tag-manage scripts it calls. CI fails when a copy drifts from its source.

### Fixed

- **The bundle check no longer says "not running as a Claude Code plugin" inside the plugin.** Claude Code does not pass `CLAUDE_PLUGIN_ROOT` to shell commands, so every plugin run printed the note and claimed the frontmatter hook was off. The check now recognises the plugin by its folder layout; a skill folder installed alone (skills.sh) still gets the note. Found in a run inside Obsidian via Claudian.
- **tag-manage: the report folder from the config note is checked when it is read** as well as when it is set. A `reportDir` that leads outside the vault, directly or through a symlink, is refused with the value named, and no report is written.
- **note-quality-check: every write before the move; partial answers; clearer gate** (#143, found in the v0.6.0 live run). Trash metadata, tag and skill-log callout are written at the note's original path, checked, and only then is the note moved; nothing is written inside `_trash/` or `099_Archive/`. A note the answer leaves undecided is asked about once, then recorded as Park. The Trash gate takes notes back with `park 2` (not `keep 2`, easy to confuse with Keep) and no longer shows a "modified" date without a defined source. Keep and Park write nothing to the note. The `trash_origin` example in `references/trash-concept.md` uses single quotes, as the quoting rule requires.
- **property-describe: a missing field, TBD writes, notes without tags** (#144, found in the v0.6.0 live run). Step 5 names recipe (c) for a note that has no `description`. Notes that get `description: TBD` now appear in the preview before anything is written, and get the tag and the skill-log row like every other write. Recipe (d) in `references/yaml-edits.md` says how to add a `tags:` field when a note has none (shared by every skill that tags). It also recognises a quoted `"tags":` or `'tags':` key, so such a note keeps its existing tags instead of having them replaced. Recipe (g) reorders only in a skill that names it; property-describe does not.

- **A skill's write keeps the note's real creation time and an honest modification time** (#142). The birthtime restore used `touch -t` with YAML `created`, which set the creation **and** modification time to `created` 00:00: the real time of day was lost and the modification time moved into the past. `scripts/file-times.sh` captures the birthtime before the write and restores exactly that afterwards, leaving the modification time at the write time; `created` is used only when it names an earlier day. The restore goes through UTC and a reference file, so a time inside the repeated daylight-saving hour and the fractional seconds of the modification time survive. macOS only: on Linux the birthtime cannot be set, and `restore` is a no-op that says so.

## [0.6.0] — 2026-12-10

> **Safety release.** Before 0.6.0, `property-enrich` and `property-describe` wrote titles and descriptions unquoted. A value such as `Dossier: Example GmbH`, `**Bold heading**` or a description with an apostrophe made the whole frontmatter of the note unparseable, and Obsidian then showed no properties for it. 0.6.0 single-quotes every free-text value a skill writes (titles, descriptions; dates and lists stay as they are) and checks the notes it writes: Claude's Write/Edit through a plugin hook, OVA's own Node scripts in code before the write, and writes made through other scripts only by an instruction in each SKILL.md, not by a mechanism. If you ran either skill before, check your vault with the command in the release notes.

### Documentation

- **The docs say what the skills do.** README and ROADMAP no longer list `aliases`, `source` and `priority` as fields `property-enrich` fills (it fills `title`, `created`, `modified`); ROADMAP no longer calls v0.2.0 the current release (it is v0.5.0); shipped examples and assets no longer carry folder names from the maintainer's own vault (the inbox-drafts base now filters `Inbox`, adapt it to yours).

### Added

- **`skill-library-sync`: `reference_host` keeps writes on one machine** (#126). The inventory is per machine, so with a vault synced between two Macs a confirmed `apply --write` on the second rebuilt the library in its picture (measured on a real library: 26 notes created, 48 moved to the retired folder, and the retire guard let it through). With `reference_host` set, `scan`, `diff` and the `apply` preview still run anywhere and name the reference machine; `apply --write` elsewhere refuses with exit 2 and writes nothing. Unset, nothing changes.

- **A post-write parse check for every note a skill writes.** After a write, the frontmatter of each written note is checked. Three paths, and only the first two are enforced: a plugin hook (`hooks/hooks.json`, PostToolUse on `Write`/`Edit`) reports such a note to Claude in every session where OVA is enabled, scoped to `$OBSIDIAN_VAULT_PATH` (or a folder with `.obsidian` above it) and silent for notes that were already invalid before the write; OVA's own Node writers (`tag-manage`, `ai-paste-cleanup`, `skill-library-sync`) refuse a write that would break a parseable note, before the first file is touched; and the skills that write through scripts call `scripts/check-frontmatter.js` after each batch and restore any note it reports. The hook reports and does not undo: the skill restores the original. The script path is an instruction in the skill, not enforced. The checker uses Node built-ins only; without `node` on PATH the hook does nothing.

### Changed

- **`skill-library-sync` never searches the whole vault when `library_path` is unset** (#93). Without a configured library folder, `diff` and the `apply` preview built their plan over the vault root and picked up every `Skill – *.md` anywhere in the vault, including notes kept elsewhere on purpose (only `apply --write` refused). Now `scan` reads no notes and says so, and `diff` and `apply` (preview and `--write`) refuse with exit 2 and name the setting to fill in. If you never set `skill_library.library_path`, set it to the folder that holds your skill notes.
- **`tag-manage`: one canonical for AI agents** (#106). The shipped dictionary mapped `ai-agents` to `AI-Agents` but `aiagent` to `AIAgent`, so one vault could end up with two canonicals for one concept. Every spelling now resolves to `AI-Agents`. If you adopted `AIAgent` after v0.5.0, the next audit recommends renaming it to `AI-Agents`; to keep `AIAgent`, add `"aiagent": "AIAgent"` under `compounds` in your config.

### Fixed

- **A field written with a quoted key (`"description":`) is found, not written a second time.** The YAML edit recipes matched only the plain `description:`, so a skill adding a description to such a note appended a second `description:` and gave the note the same key twice. The recipes now match `field:`, `"field":` and `'field':` and keep the key as written. `tag-manage` had the same gap in code: it read no tags from a note with `"tags":` and left an old tag behind on a rename; it now reads and rewrites the quoted key. The post-write parse check now also rejects a key that appears twice in one mapping.
- **`note-quality-check` shows what a note says before it goes to the trash.** Trash is chosen per note number only; `all T` and a range such as `1-5 T` are refused. Before anything moves to `_trash/`, every note marked T is shown with its path, the reason it was listed and the first ten lines of its body, and the user confirms that set. The walk-through table now carries a Why column, so a suggestion comes with its reason.
- **`tag-manage`: IDs from an older report can no longer pick operations from a newer audit** (#129). Recommendation IDs are numbered per audit, the sidecar files have fixed names and every audit overwrites them, while older reports stay on disk. Reading `--ids 1,3` from an older report could therefore merge or remove tags that report never showed. Every audit now has a run id, printed in the report summary (`**Run:**`) and stamped on each recommendation in its sidecars. `plan` and `apply --from-recs` take `--run <id>` and refuse with exit 2, writing nothing, when the sidecar belongs to a different audit or when `--run` is missing for an audit-written sidecar. Hand-written sidecars without run ids (such as tag-organize's merges) work as before.
- **`property-enrich` and `property-describe` no longer write a title or description that breaks a note's frontmatter.** Both wrote free-text values unquoted, so a value such as `Dossier: Example GmbH`, `**Bold heading**`, or a description with an apostrophe inside single quotes made the whole frontmatter unparseable, and Obsidian then showed no properties for that note. Free-text values are now written single-quoted with apostrophes doubled (`references/yaml-edits.md`, "Quoting written values"); dates, numbers, booleans and lists keep their type. If you ran either skill before this release, some of your notes may be affected: the release notes will carry a one-line check and the repair.
- **`skill-library-sync` no longer retires a note whose `ort` names a skills folder instead of a skill** (#99). The retirement check looked for `SKILL.md` directly under the recorded path. When a note recorded a plugin's `skills/` folder (one level too high), the check missed, and the note was treated as retired although the plugin and its skills were live. A recorded path that still exists but holds no `SKILL.md` now lands in `unverified` with the reason `ort-is-not-a-skill-directory`; only a path that is gone entirely counts as retired.
- **`tag-manage` and `tag-organize` never overwrite an earlier report** (#109). Report and proposal file names carry the UTC minute, so two runs in the same minute (a one-note canary, then the rest) or with the same `--date` wrote to one name and the earlier report was lost without a word. A run that finds its name taken now writes `<name> (2).md`, `(3)`, and so on. Numbered reports are still recognised as reports and stay out of the next scan.
- **`skill-library-sync` keeps the `Plugin/Version` line in a note's body** (#122). Notes written before the renderer existed show `**Plugin/Version:**` under `**Ort:**`; a relocate re-wrote them without it, so the version was visible only in the frontmatter field `plugin`. A created or relocated note now shows the line whenever `plugin` is set. Notes the sync leaves unchanged are not rewritten, so notes created or relocated before this fix keep their current shape until their next relocate or rename.
- **`skill-library-sync`: a plugin you develop can be installed and a `source_root` at the same time** (#123). Every skill of such a plugin appeared twice (cache path and repo path) and the run declined with a `duplicate-inventory-entry` conflict per skill; leaving the repo out instead made its skills look gone on a machine without the install, so one synced config could not fit two machines. When the root's `.claude-plugin/plugin.json` names the installed plugin, each skill in both is now one skill at the repo path, and `diff` and `apply` list every such pair under `folded`. If your notes record the installed cache path, the next run relocates them to the repo path.
- **`skill-library-sync` no longer creates a second note for a skill the library already files under another origin** (#98). Every skill found under a `source_root` was labelled `org-plugin`, and notes were matched by name and origin only, so a hand-filed note such as `Projekt-lokal/Skill – ogc-reply (projekt-lokal).md` found no partner: `apply --write` added a duplicate while the original was held back from retirement. A skill that finds no note by name and origin is now matched by the location its note records (`ort`, read the same way the retirement check reads it), keeps the note's own origin, and is left untouched. Two notes for one skill at one location, both still unmatched after the match by name and origin, are reported as an `ambiguous-ort-match` conflict rather than guessed. Not changed: a new `source_root` skill with no note is still labelled `org-plugin` (#100).
- **`tag-manage`: dictionary entries now apply below a hierarchy prefix** (#106). A dictionary entry for `ai-agents` renamed `AI-Agents` but left `AI/AI-Agents` untouched. Each segment of a nested tag is now looked up too; only the segments the dictionary knows change, every other segment stays exactly as written. Nested tags with a brand segment (`Projects/github`) are included, so the number of recommendations can go up after this update.
- **`tag-manage`: `plan` and `apply` say what a merge did not reach** (#106). tag-manage never reads notes in `_`-prefixed folders, so a merge leaves the old tag there. The output now ends with a **Not reached** block listing those folders and their note counts, instead of implying the merge was complete. It reports the counts the scan already has; it does not read those notes.

## [0.5.0] — 2026-09-24

### Added

- **`tag-manage`: frontmatter-only mode** (#106). Set `"bodyTags": "report"` in `Tag Manage Config.md` and inline `#tags` in note text are no longer treated as tags: not counted, never rewritten, listed in the audit for you to review. Default behaviour is unchanged.

### Fixed

- **`tag-manage` no longer destroys brand spellings** (#106). A tag the vault already spells correctly is no longer "corrected" by the capitalisation heuristic: `VibeCoding` stays `VibeCoding`, `iOS` stays `iOS`, `macos` becomes `macOS`. When two correct-looking spellings disagree (`Omnopsis` / `OMNOPSIS`) the audit makes no recommendation instead of picking one by capitalisation — a `brands` entry in your config settles it. Found in a run against a real 1,800-note vault.
- **`skill-library-sync` no longer retires skills it was never told to look for** (#90). A retirement now means the skill was actually looked for: before a note is retired, the single location that note records in its own `ort` frontmatter is checked for a `SKILL.md`. A skill still sitting there is never retired — it is reported as `unverified`, with the reason, and left exactly where it is. Found by the first run against a real vault, which planned to stamp five live skills as gone purely because no source roots were configured. An empty `source_roots` is the absence of evidence, not evidence of absence.
- **`skill-library-sync` now sees skills installed as symlinks.** A symlinked skill directory in `~/.claude/skills` was invisible to the inventory (`readdirSync` reports a symlink as "not a directory"), and a skill missing from the inventory is a skill the apply path retires. This affected the direct-symlink install mode the project documents for its own development. Dangling links, and links pointing at anything without a `SKILL.md`, are still correctly ignored.
- **`skill-library-sync` no longer discards your own frontmatter and tags** (#91). A relocate or rename replaced the whole frontmatter block, so any key you had added and any tag beyond the two generated ones vanished — no conflict, no warning, exit 0. The skill now owns only the fields it derives from the inventory (`title`, `type`, `description`, `herkunft`, `ort`, `plugin`, `status`, `created`, `last_modified`, and the `Claude/ClaudeCode` + `Skill/<origin>` tags) and carries everything else through verbatim, as lines, so a value it does not understand survives unexamined. The origin tag stays owned: a relocate can change the origin, and a stale one must not survive. A note with nothing extra renders byte-for-byte as before.

## [0.4.0] — 2026-08-26

### Added

- **`skill-library-sync`.** Reconciles a vault's Skill Library against the skills that actually exist — your own skills, installed plugins, and configured source repositories — read from named sources only, never a filesystem search. `scan` and `diff` are read-only; `apply` (preview by default, `--write` to act) creates notes for skills with none, relocates notes whose skill moved, retires notes for skills that no longer exist (never deletes — moves to a retired subfolder with `status: entfallen`), and renames notes that gained a second origin. Two independent write-side caps (a mass-change ceiling and a retire-specific cap, each overridable) and an empty-inventory refusal guard against acting on a misconfigured or stale scan.

### Note on this release

This version bump matters beyond the new skill. Forty-two commits landed on `main` between v0.3.0 (2026-06-27) and this release without the version number moving, so an installed plugin has been stale since 2026-06-27 and `claude plugin update` has been answering "already at the latest version (0.3.0)" the entire time — silently withholding every one of those commits, including two fixes already on `main` and already believed shipped:

- **#41 — the body-boundary fix** (`fix(skills): boundaries no longer deny the body write they mandate`, 2026-08-13): the Nahbereich boundary callout in `inbox-sort` and `property-classify` had been forbidding the very body write those skills' own steps require.
- **#83 — the payload cleanup** (`fix: stop shipping an org-internal session policy in the plugin payload`, 2026-07-30): an org-internal session policy file was being distributed inside the public plugin payload.

v0.4.0 delivers `skill-library-sync` and everything stranded behind the unmoved number, in one release a `claude plugin update` will actually pick up.

## [0.3.0] — 2026-06-27

### Added

- **Canonical property order.** `property-enrich` now finalizes frontmatter into a consistent, human-readable order — `title` first, `description` second, then `type`/`status`/`created`/`modified`, your custom fields, and `tags` always last. The reorder moves each property as a whole unit (a key plus its list items or multi-line value), so list items are never orphaned. It is idempotent (a note already in order is left untouched) and configurable via `property_order`.
- **`modified` carries a time.** `property-enrich` now writes `modified` as `YYYY-MM-DD HH:MM` instead of date-only, so it stays greppable and renders as text in Obsidian rather than a date-picker widget.

### Fixed

- **Tag separator variants now fold together.** A brand or compound tag written without its separator now merges into the canonical form: `MercedesBenz` / `mercedes_benz` → `Mercedes-Benz`, `AIML` → `AI-ML`. Previously these survived tag cleanup because matching required the exact hyphenated spelling.
- **Tag-organize keeps brand names whole.** A family of LinkedIn tags is now proposed under the parent `LinkedIn` instead of the truncated `Linked` (the name builder split the brand at its internal capital letter). Applies to internal-capital brands generally (ChatGPT, FastAPI, …).

### Changed

- **The plugin now meets its own frontmatter standard.** Report notes the plugin writes into your vault carry `title` + `description` + `tags` in canonical order. The machine-read findings ledger (`_vault-autopilot/findings/`) keeps its minimal schema as a documented, intentional exception (it is data storage, not a human-facing note).
- **Tag organization matured.** The tag-organize workflow that developed across the 0.2.x line — the browsable proposal note, the Implement / Decide / Ignore confidence triage with per-family note counts, and declared-hierarchy nesting — is consolidated under this release.

## [0.1.5] — 2026-05-07

### Added

- Cross-platform clone-cluster warning. When you clone an Obsidian vault, every file's filesystem creation date gets reset to the clone moment. macOS and Linux users now also see a non-blocking warning at the start of each skill run if their vault shows a clone-cluster pattern — previously this was a Windows-only warning.

### Fixed

- **macOS timezone bug in clone-cluster detection.** A bug in v0.1.4's clone-detection logic compared timestamps using a format that returned local time tagged with a UTC marker. On any macOS machine outside the UTC timezone, the comparison was off by the local-UTC offset and silently produced wrong skip verdicts, causing date-derivation skills to write the clone time as the note's creation date.

### Notes

If you ran `property-enrich` on a cloned vault under v0.1.4 on a non-UTC macOS host between 2026-05-07 (v0.1.4 ship) and v0.1.5 upgrade, some files may have the clone time saved as their `created` date. Just upgrading to v0.1.5 and re-running `property-enrich` is **not enough** — the skill is additive-only and won't overwrite an existing `created` value. Three-step remediation:

1. Run `scripts/detect-clone-cluster.sh` against your vault to identify the cluster window.
2. For each file with a `created` value inside that window, blank the `created` field (delete the YAML line).
3. Re-run `property-enrich`. Files with no alternative date source (filename `YYYY-MM-DD` pattern, git first-commit) will surface as findings instead of being silently overwritten.

Linux, Windows, and UTC-macOS hosts were not affected.

## [0.1.4] — 2026-05-07

### Fixed

- **Windows trailing-dot folder enumeration.** Windows silently strips trailing dots and trailing spaces from folder names when enumerating files. A folder like `030_Systems - reference material.` was invisible to PowerShell — every skill walking the vault missed files inside. Fixed by using the Windows extended-path prefix (`\\?\`).
- **Clone-cluster skip gate.** When a vault clone collapses every file's creation time onto the clone moment, skills now skip writing `created` for affected files instead of poisoning them with the clone time. Recoverable absence is strictly better than poisoned presence. The user gets a clear list of skipped files in the report.
- **Robocopy clone integrity preflight.** Windows users now see a non-blocking warning at the start of each skill run if their vault shows a clone-time birthtime cluster — even when `robocopy /COPY:DAT` was used (post-clone Windows background services can reset creation times back to the clone moment).
- **Duplicate-key resolution.** When YAML frontmatter contains the same key twice with different values (e.g. `status: draft` AND `status: ready-for-designer`), skills now abort the repair and surface a finding instead of silently picking one value.

## [0.1.3] — 2026-04-29

### Added

- Pre-write YAML sanity check across all property-writing skills (defense-in-depth, idempotent).
- Recognition of German DACH date format (`DD.MM.YYYY[, HH:mm:ss]`) in `property-enrich`.

### Fixed

- **Apple Notes import frontmatter repair.** Skills now detect and repair the quoted-key pattern that Apple Notes occasionally leaves in exports (e.g. `"created:":` instead of `created:`). Strict YAML parsers cannot read these, so without the repair the date was lost and the skill fell back to filesystem birthtime.

## [0.1.2] — 2026-04-27

### Fixed

- **YAML and Markdown edit safety.** Skills no longer use multi-line regular expressions for YAML or callout edits — both caused subtle frontmatter corruption in earlier versions. Line-by-line edit recipes are now codified in a shared reference and called by every property-writing skill.

### Added

- Vault-side findings ledger (`_vault-autopilot/findings/<YYYY-MM-DD>-<skill>.md`) for cross-session continuity. Append-only — prior findings are never edited or renumbered.

## [0.1.1] — 2026-04-27

### Fixed

- Windows preflight gate now runs on every skill invocation, with no caching across conversation turns. A previous gate could be skipped via "Resume Session" if the registry value had changed mid-conversation.

### Changed

- Plugin marketplace cache: version bump enables existing installs to receive updates. The marketplace caches plugin content by version field, so every release that touches plugin content bumps the version.

## [0.1.0] — 2026-04-01

### Added

- Initial release with 4 launch-scope skills: `inbox-sort`, `note-rename`, `property-enrich`, `property-describe`.
- Three additional skills (`note-quality-check`, `property-classify`, `tag-manage`) shipped as in-development / planned (see README's "On the Roadmap" section).
- Shared run history (`logs/run-history.md`) and changelog (`logs/changelog.md`).
- Windows preflight gate for the four launch-scope skills.
- Soft-delete to `_trash/` with recovery metadata for all destructive operations.
- Skill log: `VaultAutopilot` tag and per-note callout history for every processed note.

<!-- Release-tag links will be added once GitHub releases are published. For per-component change detail, see logs/changelog.md. -->

