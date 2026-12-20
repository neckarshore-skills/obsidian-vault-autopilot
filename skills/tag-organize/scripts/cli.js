'use strict';
// tag-manage — fs + CLI shell over the deterministic engine in tags.js.
// Subcommands:
//   audit <vault>                 read-only inventory + findings (Stage 1)
//   plan  <vault> --ops ops.json  dry-run: per-note diffs + guards, writes nothing (Stage 1)
//   apply <vault> --ops ops.json --write   execute behind the confirm gate (Stage 2)
//
// Safety mirrors ai-paste-cleanup: plan-then-write (transform every note in memory,
// guards throw BEFORE any write), in-place fs.writeFileSync (preserves birthtime —
// no new inode, unlike the Edit/Write tools), exit codes 0 / 1 / 2.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { assertWritable } = require('./lib/frontmatter-check.js');
const { applyOps, auditFindings, buildInventory, frontmatterTags } = require('./tags.js');
const { analyze } = require('./analysis.js');
const { classifyTag } = require('./convention.js');
const { buildRecommendations, buildRemovalRecommendations, buildContext } = require('./recommend.js');
const { parseHierarchy, buildNestRecommendations } = require('./hierarchy.js');
const { clusterByName, scoreCluster } = require('./induce.js');
const { renderReport, renderProposal, REPORT_MARKER_TAG } = require('./report.js');
const { loadConfig, extractJsonFence } = require('./config.js');
const { suggestReportDir, setReportDir, setHierarchy, resolveConfigReportDir } = require('./report-home.js');
const { validateRecs } = require('./validate.js');
const { snapshotBeforeWrite } = require('./vault-snapshot.js');

// tag-manage, or tag-organize in its generated copy.
const SKILL = path.basename(path.dirname(__dirname));

// Default mass-change ceiling: a single op touching more notes than this aborts.
const DEFAULT_MASS_CHANGE_THRESHOLD = 50;
const SKIP_DIRS = new Set(['node_modules']);

class MassChangeError extends Error {
  constructor(count, threshold, op) {
    const what = op ? `operation ${JSON.stringify(op)}` : 'this plan';
    super(`Mass-change guard: ${what} would touch ${count} notes (> threshold ${threshold}). Aborting; nothing written. Re-run with a higher --max or split the operation.`);
    this.name = 'MassChangeError';
    this.count = count;
    this.threshold = threshold;
    this.op = op || null;
  }
}

// _-folders the scan must NEVER reach — deleted notes, secrets, plugin state.
// Used ONLY to classify the exclusion REPORT (loud warning vs quiet one-liner);
// it does not change WHAT is scanned (every _-folder is skipped, same as before).
const PROTECTED_UNDERSCORE = new Set(['_trash', '_secret', '_vault-autopilot']);
// Privacy: never emit how many notes live in these — a count is itself a small leak.
const COUNT_SUPPRESSED_UNDERSCORE = new Set(['_secret']);

// Count *.md recursively under an excluded dir, skipping only dot-dirs/node_modules.
// A nested _-folder IS user content -> its notes fold into the parent's count (the
// exclusion is reported at top-most-excluded granularity, not per nested level).
function countMarkdown(dir) {
  let n = 0;
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (e.name.startsWith('.') || SKIP_DIRS.has(e.name)) continue;
    const full = path.join(dir, e.name);
    if (e.isDirectory()) n += countMarkdown(full);
    else if (e.isFile() && e.name.endsWith('.md')) n += 1;
  }
  return n;
}

// Single-pass walk. Returns scanned *.md files (identical to the old walkMarkdown)
// AND the _-folders that were skipped — the #236 blindspot: walkMarkdown silently
// drops every _-prefixed folder, so real content in _Work/_Personal vanishes from
// every scan and a finding of `0` reads as "whole vault clean". excluded reports each
// top-most skipped _-folder that holds markdown, flags protected meta-folders, and
// suppresses _secret's count. Scan behavior is UNCHANGED — .files === walkMarkdown(dir).
function walkWithExclusions(dir, root = dir) {
  const files = [];
  const excluded = [];
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (e.name.startsWith('.') || SKIP_DIRS.has(e.name)) continue; // dot / node_modules: outside the partition, never reported
    const full = path.join(dir, e.name);
    if (e.name.startsWith('_')) {
      // A skipped _-entry. Only folders that actually hold markdown are worth surfacing.
      if (e.isDirectory()) {
        const noteCount = countMarkdown(full);
        if (noteCount > 0) {
          excluded.push({
            folder: path.relative(root, full),
            noteCount: COUNT_SUPPRESSED_UNDERSCORE.has(e.name) ? null : noteCount,
            protected: PROTECTED_UNDERSCORE.has(e.name),
          });
        }
      }
      continue; // never recurse-for-scan into a _-entry (scan behavior preserved)
    }
    if (e.isDirectory()) {
      const sub = walkWithExclusions(full, root);
      files.push(...sub.files);
      excluded.push(...sub.excluded);
    } else if (e.isFile() && e.name.endsWith('.md')) {
      files.push(full);
    }
  }
  if (dir === root) excluded.sort((a, b) => a.folder.localeCompare(b.folder, 'en', { sensitivity: 'base' }));
  return { files, excluded };
}

// Back-compat: *.md paths only, skipping dirs/files starting with '.' or '_'
// (plugin-reserved / protected — _trash, _secret, .obsidian, _vault-autopilot.md)
// and node_modules. Callers that need the skipped-folder report use walkWithExclusions.
function walkMarkdown(dir) {
  return walkWithExclusions(dir).files;
}

function readNotes(dir) {
  return walkMarkdown(dir).map((p) => ({ path: p, text: fs.readFileSync(p, 'utf8') }));
}

function auditVault(dir) {
  return auditFindings(readNotes(dir));
}

// Plan-then-write core. Transforms every note in memory first; the survival guard
// inside applyOps (and any injected throwing transform) aborts before any write.
function applyToVault(dir, ops, opts = {}) {
  const write = !!opts.write;
  const threshold = opts.massChangeThreshold ?? DEFAULT_MASS_CHANGE_THRESHOLD;
  const tagOpts = opts.tagOpts || {};
  const transform = opts.transform || ((text) => applyOps(text, ops, tagOpts));

  // One walk: the notes this run reaches AND the _-folders it does not (#106 item 5).
  const { files, excluded } = walkWithExclusions(dir);
  const notes = excludeReportArtifacts(files.map((p) => ({ path: p, text: fs.readFileSync(p, 'utf8') })), dir, opts.reportDirAbs);

  // Mass-change guard is PER-OP (the brief: "if an operation would touch more than
  // a threshold of notes"). A single catastrophic op aborts even if the plan total
  // is modest; several individually-safe ops do not aggregate past the threshold.
  // Skipped when a transform is injected (test seam) since per-op counting uses the
  // real engine, not the injected transform.
  if (!opts.transform) {
    for (const op of ops) {
      const opCount = notes.filter((n) => applyOps(n.text, [op], tagOpts).changed).length;
      if (opCount > threshold) throw new MassChangeError(opCount, threshold, op);
    }
  }

  const planned = notes.map((n) => {
    const r = transform(n.text); // may throw SurvivalError or an injected error
    return { path: n.path, before: n.text, after: r.text, changed: !!r.changed, bodyResidual: r.bodyResidual || [] };
  });

  const changedCount = planned.filter((p) => p.changed).length;

  let wrote = false;
  if (write) {
    // Post-write parse check, enforced in code: validate every planned note before the
    // first write, so a batch that would break a frontmatter writes nothing.
    for (const p of planned) if (p.changed) assertWritable(p.path, p.before, p.after);
    if (changedCount > 0) snapshotBeforeWrite(dir, SKILL); // throws: no snapshot, no write
    for (const p of planned) if (p.changed) fs.writeFileSync(p.path, p.after, 'utf8');
    wrote = true;
  }
  return { planned, changedCount, fileCount: planned.length, wrote, excluded };
}

function planVault(dir, ops, opts = {}) {
  return applyToVault(dir, ops, { ...opts, write: false });
}

// Returns true iff fileAbs is located inside dirAbs.
// Handles the root case (dirAbs == scan root) and sibling-prefix false-positives
// (e.g. "Meta/Tag Management" must NOT exclude "Meta/Tag Management Notes/x.md").
function isInside(dirAbs, fileAbs) {
  const rel = path.relative(dirAbs, fileAbs);
  return rel === path.basename(fileAbs) || (!!rel && !rel.startsWith('..') && !path.isAbsolute(rel));
}

// Returns true iff the note is a report artifact that runAudit (or a later slice) wrote
// into the report home. Two signals:
//   1. filename — the dated `<date> Tag Analysis Report - *.md` + the recs JSON;
//   2. frontmatter marker (Meta/TagManagement) — catches SIBLING artifacts that do NOT
//      match the dated filename (Master Summary, Tag Index, Cookbook, Roadmap, overview
//      notes). F1 / OBI-2026-06-21-3: filename-only exclusion left these scanned (inventory
//      pollution) and apply-eligible (rewritten on --write).
// markerEligible is false when reportDir == the vault root, preserving the documented
// invariant that real notes are never dropped at root (only named artifacts are there).
const isReportArtifact = (note, markerEligible) => {
  const b = path.basename(note.path);
  if (b === '.tag-manage-recommendations.json' || / Tag (Analysis Report|Organize Proposal) - .+\.md$/.test(b)) return true;
  if (markerEligible && frontmatterTags(note.text).some((f) => f.tag.toLowerCase() === REPORT_MARKER_TAG.toLowerCase())) return true;
  return false;
};

// Drop report artifacts that live inside reportDirAbs. Marker-based exclusion is gated to
// a non-root reportDir (path-resolved compare) so reportDir == vault root still scans every
// real note (only named artifacts excluded there). Shared by audit and the apply/plan path.
function excludeReportArtifacts(notes, dir, reportDirAbs) {
  if (!reportDirAbs) return notes;
  const markerEligible = path.resolve(reportDirAbs) !== path.resolve(dir);
  return notes.filter((n) => !(isInside(reportDirAbs, n.path) && isReportArtifact(n, markerEligible)));
}

// Issue #109: a report is a record and is never overwritten. Two runs in the same
// UTC minute (a canary, then the rest) share a stamp, and with an explicit --date
// every run of that date does. The first free name wins: `<base>.md`, then
// `<base> (2).md`, `<base> (3).md`, created exclusively. isReportArtifact still matches the
// numbered names, so they stay out of the next scan.
function writeUniqueReport(dirAbs, base, content) {
  // 'wx' creates the file or fails with EEXIST, so two overlapping runs can never
  // pick the same name and replace each other (CodeRabbit on #128).
  for (let n = 1; ; n += 1) {
    const candidate = path.join(dirAbs, n === 1 ? `${base}.md` : `${base} (${n}).md`);
    try {
      fs.writeFileSync(candidate, content, { encoding: 'utf8', flag: 'wx' });
      return candidate;
    } catch (err) {
      if (err.code !== 'EEXIST') throw err;
    }
  }
}

// #129: a run id binds a report to the sidecars written with it. Random, not the report
// name: the unique name is only known after the write, and the id must be in the report.
function newRunId() {
  return `${new Date().toISOString().slice(0, 16).replace(/[-:T]/g, '')}-${crypto.randomBytes(3).toString('hex')}`;
}

function runAudit(dir, { date, fileStamp = '', defaultsPath, configText, reportDirAbs, nameSuffix = '', runId = newRunId(), sameRun = false }) {
  const dict = loadConfig({ defaultsPath, configText });
  const tagOpts = { body: dict.bodyTags !== 'report' };
  // Walk once: scanned files + the _-folders the scan skips (#236 blindspot).
  // excluded feeds the report's Scan Coverage section so a finding of `0` is never
  // read as "whole vault clean" when real content sits in _Work/_Personal/etc.
  const { files, excluded } = walkWithExclusions(dir);
  // Exclude only report artifacts inside reportDirAbs — never real notes.
  // This prevents a written report note from poisoning the next audit scan,
  // while keeping every real note in scope even when reportDirAbs == the vault root.
  const notes = excludeReportArtifacts(files.map((p) => ({ path: p, text: fs.readFileSync(p, 'utf8') })), dir, reportDirAbs);
  const inventory = buildInventory(notes, tagOpts);
  const findings = auditFindings(notes, tagOpts);
  // Body-tag findings render vault-relative with forward slashes: basenames collide across
  // folders, and a Windows path would not split on '/'.
  findings.bodyTagNotes = findings.bodyTagNotes.map((x) => ({ ...x, path: path.relative(dir, x.path).split(path.sep).join('/') }));
  const analysis = analyze(notes, inventory, tagOpts);
  const recommendations = buildRecommendations(inventory, dict, notes);
  // NEST (Phase 1): declared-hierarchy promotions, computed from the parsed config.
  // Kept in a SEPARATE list + file so the default cleanup ("apply all" of the recs
  // file) never silently re-homes tags; nest is opt-in via --from-recs the nest file.
  const { map: hierMap, errors: hierarchyErrors } = parseHierarchy(dict.hierarchy);
  const nestRecommendations = buildNestRecommendations(inventory, hierMap, notes, tagOpts);
  // Slice 1a: numeric-artifact removal candidates. Destructive + opt-in, so kept in
  // a SEPARATE list + file (mirrors nest) — never bundled into the default "apply all".
  const removalRecommendations = buildRemovalRecommendations(inventory, findings.numericArtifacts, notes, tagOpts);
  for (const list of [recommendations, nestRecommendations, removalRecommendations]) {
    for (const r of list) r.run = runId;
  }
  const ctx = buildContext(inventory, dict);
  const violators = inventory.filter((r) => classifyTag(r.display, ctx).violation).length;
  const conformityPct = inventory.length ? Math.round(((inventory.length - violators) / inventory.length) * 100) : 100;
  const coveragePct = analysis.totalNotes ? Math.round((analysis.taggedNotes / analysis.totalNotes) * 100) : 0;
  const singletonRatioPct = inventory.length ? Math.round((analysis.singletons.length / inventory.length) * 100) : 0;
  const report = renderReport({ scope: 'Vault-wide', date, analysis, findings,
    recommendations, nestRecommendations, removalRecommendations, healthScore: { conformityPct, coveragePct, singletonRatioPct }, excluded, runId });
  let reportPath = null;
  if (reportDirAbs) {
    // sameRun: the apply before this report took the snapshot; another would hold its changes.
    if (!sameRun) snapshotBeforeWrite(dir, SKILL);
    fs.mkdirSync(reportDirAbs, { recursive: true });
    reportPath = writeUniqueReport(reportDirAbs, `${date}${fileStamp ? ' ' + fileStamp : ''} Tag Analysis Report - Vault-wide${nameSuffix}`, report);
    fs.writeFileSync(path.join(reportDirAbs, `.tag-manage-recommendations.json`), JSON.stringify(recommendations, null, 2), 'utf8');
    // Separate nest file (dot-prefixed -> never scanned: not .md, not walked).
    // Applied via the existing `--from-recs <nest file> --ids ...` path; no new write code.
    // Write when there are recs, OR when a sidecar already exists -> a converged re-audit
    // (0 recs) clears the stale file to [] instead of leaving old recs that diverge from the
    // report (F-NEST-1). A vault that never had a hierarchy still gets no sidecar (no file,
    // no recs -> skip), mirroring the unconditional `.tag-manage-recommendations.json` write.
    const nestPath = path.join(reportDirAbs, `.tag-manage-nest.json`);
    if (nestRecommendations.length || fs.existsSync(nestPath)) {
      fs.writeFileSync(nestPath, JSON.stringify(nestRecommendations, null, 2), 'utf8');
    }
    // Separate removals file (same opt-in + convergence-clear contract as nest).
    const removalsPath = path.join(reportDirAbs, `.tag-manage-removals.json`);
    if (removalRecommendations.length || fs.existsSync(removalsPath)) {
      fs.writeFileSync(removalsPath, JSON.stringify(removalRecommendations, null, 2), 'utf8');
    }
  }
  return { report, recommendations, reportPath, nestRecommendations, removalRecommendations, hierarchyErrors, runId };
}

// Filter recs by --ids selection WITHOUT flattening — keeps rec.source/rec.ops intact so the
// apply-boundary guard (validateRecs) can source-gate Tier 2. selectOps flattens on top of it.
// #129: recs an audit wrote carry `run`. Applying them requires the run id of the report
// the IDs were read from; a sidecar overwritten by a later audit refuses. Recs without
// `run` (hand-written, tag-organize merges, sidecars from before this check) pass as before.
function assertRunMatches(recs, run) {
  const runs = [...new Set(recs.map((r) => r.run).filter(Boolean))];
  if (runs.length === 0) return;
  if (!run) {
    throw new Error(`this sidecar was written by audit ${runs.join(', ')}; pass --run with the run id printed in the report you read the IDs from`);
  }
  if (runs.some((r) => r !== run)) {
    throw new Error(`the IDs come from run ${run}, but this sidecar now holds a different audit (${runs.join(', ')}); read the newest report, or re-run the audit, and use its IDs`);
  }
}

function selectRecs(recommendations, selection) {
  return selection === 'all' ? recommendations : recommendations.filter((r) => selection.includes(r.id));
}

function selectOps(recommendations, selection) {
  return selectRecs(recommendations, selection).flatMap((r) => r.ops);
}

module.exports = { walkMarkdown, walkWithExclusions, readNotes, auditVault, applyToVault, planVault, MassChangeError, DEFAULT_MASS_CHANGE_THRESHOLD, runAudit, selectOps, selectRecs, runInduce, reportStamp, excludeReportArtifacts };

// ---- CLI -------------------------------------------------------------------

function loadOps(args) {
  const i = args.indexOf('--ops');
  if (i === -1 || !args[i + 1]) { console.error('error: this subcommand requires --ops <file.json>'); process.exit(1); }
  return JSON.parse(fs.readFileSync(args[i + 1], 'utf8'));
}

function getFlagValue(args, flag) {
  const i = args.indexOf(flag);
  return i === -1 ? undefined : args[i + 1];
}

function printAudit(f) {
  console.log(`tag-manage audit — ${f.totalNotes} notes, ${f.totalTags} logical tags`);
  console.log(`\nCosmetic (case variants — Obsidian already treats these as one tag; fix is opt-in):`);
  if (f.caseGroups.length) for (const g of f.caseGroups) console.log(`  ${g.key}: ${g.variants.join(' | ')}`);
  else console.log('  (none)');
  console.log(`\nFunctional duplicates (separator variants — real distinct tags):`);
  if (f.separatorGroups.length) for (const g of f.separatorGroups) console.log(`  ${g.variants.join(' | ')}`);
  else console.log('  (none)');
  console.log(`\nOrphan tags (used in a single note):`);
  console.log(f.orphans.length ? f.orphans.map((o) => `  ${o.display} (${o.file})`).join('\n') : '  (none)');
  if (f.numericArtifacts.length) console.log(`\nNumeric artifacts (invalid — not real tags):\n  ${f.numericArtifacts.join(' | ')}`);
  console.log(`\nUntagged notes: ${f.untagged.length}`);
}

function printPlan(res, header) {
  console.log(`tag-manage ${header} — ${res.changedCount} of ${res.fileCount} notes ${header.includes('WROTE') ? 'changed' : 'would change'}`);
  for (const p of res.planned.filter((x) => x.changed)) {
    console.log(`\n--- ${p.path}`);
    if (p.bodyResidual.length) console.log(`  WARN: inline body still contains removed tag(s): ${p.bodyResidual.join(', ')} (frontmatter-only removal)`);
  }
  printNotReached(res.excluded);
}

// #106 item 5: a rename/merge stops at the scan boundary. tag-manage never opens a note in a
// _-folder, so notes there keep the old tags and nothing here can say how many do. Listing
// the unreached folders (with the walker's existing counts; _secret stays count-suppressed)
// is the honest answer to "what did this merge leave behind" -- it never reads more.
function printNotReached(excluded) {
  const ex = Array.isArray(excluded) ? excluded : [];
  if (!ex.length) return;
  const item = (e) => (typeof e.noteCount === 'number'
    ? `\`${e.folder}\` (${e.noteCount} ${e.noteCount === 1 ? 'note' : 'notes'})`
    : `\`${e.folder}\``);
  const open = ex.filter((e) => !e.protected);
  const prot = ex.filter((e) => e.protected);
  console.log(`\nNot reached: ${ex.length} _-${ex.length === 1 ? 'folder is' : 'folders are'} outside this run. Notes there keep their tags; they were not checked for the old tags.`);
  if (open.length) console.log(`  ${open.map(item).join(', ')}`);
  if (prot.length) console.log(`  protected (never read): ${prot.map((e) => `\`${e.folder}\``).join(', ')}`);
}

// Filename time-stamp. Explicit --date => '' (deterministic names; the test seam).
// Otherwise the UTC HHMM of the run instant, so same-day re-runs get distinct names
// instead of overwriting. Restores pre-2026-06-24 behavior; slice(0,10) had dropped it.
function reportStamp(isoString, hasExplicitDate) {
  if (hasExplicitDate) return '';
  return isoString.slice(11, 16).replace(':', '');
}

// Resolve config discovery + report-dir from CLI flags and vault-level config note.
// Returns { defaultsPath, configText, reportDirAbs, date, fileStamp } — shared by audit and apply.
function resolveReportContext(target, rest) {
  const defaultsPath = path.join(__dirname, '..', 'references', 'tag-overrides.default.json');
  const cfgFlag = getFlagValue(rest, '--config');
  let configText = null;
  if (cfgFlag) {
    configText = fs.readFileSync(cfgFlag, 'utf8');
  } else {
    const found = walkMarkdown(target).find((p) => path.basename(p) === 'Tag Manage Config.md');
    configText = found ? fs.readFileSync(found, 'utf8') : null;
  }
  const cfg = configText ? extractJsonFence(configText) : null;
  const reportDirFlag = getFlagValue(rest, '--report-dir');
  const reportDirAbs = reportDirFlag
    ? path.resolve(reportDirFlag)
    : (cfg && cfg.reportDir ? resolveConfigReportDir(target, cfg.reportDir) : null);
  const dateFlag = getFlagValue(rest, '--date');
  const iso = new Date().toISOString();
  const date = dateFlag || iso.slice(0, 10);
  const fileStamp = reportStamp(iso, !!dateFlag);
  return { defaultsPath, configText, reportDirAbs, date, fileStamp };
}

// tag-organize Slice 1 (induce-structure): build the inventory, propose name-based
// candidate families, and write them to a dot-prefixed proposal sidecar (never scanned
// by walkMarkdown -> no self-poisoning). The agent reviews the proposal, reads content
// only for uncertain families, then persists approved clusters via set-hierarchy; the
// nest itself rides the existing applyOps path (no new write code in Slice 1).
function runInduce(dir, { reportDirAbs, date, fileStamp = '', scope = 'Vault-wide', declaredParents = [], brands, tagOpts = {} } = {}) {
  // Walk once: scanned files + the _-folders the scan skips (#236 blindspot) — the induce
  // proposal must disclose them too, not just the audit report.
  const { files, excluded } = walkWithExclusions(dir);
  // Exclude report artifacts before scanning — mirrors runAudit (matters when reportDir is
  // a non-underscore dir that walkMarkdown would otherwise scan, incl. a prior proposal note).
  const inventory = buildInventory(excludeReportArtifacts(files.map((p) => ({ path: p, text: fs.readFileSync(p, 'utf8') })), dir, reportDirAbs), tagOpts);
  // brands keeps internal-camelCase brand names whole (LinkedIn, not Linked) for parent naming.
  const clusters = clusterByName(inventory, { brands }).map((c) => ({ ...c, ...scoreCluster(c, { declaredParents }) }));
  const outDir = reportDirAbs || dir;
  snapshotBeforeWrite(dir, SKILL);
  fs.mkdirSync(outDir, { recursive: true }); // ensure the report home exists before any write
  const outPath = path.join(outDir, '.tag-organize-clusters.json');
  fs.writeFileSync(outPath, JSON.stringify(clusters, null, 2), 'utf8');
  // Human-readable proposal note: written only when a report home is configured (mirrors the
  // audit report, so the root edge-case where nothing excludes it does not arise). The dot-sidecar
  // above is always written (dot-prefixed -> walkMarkdown skips it at root, no self-poisoning).
  let notePath = null;
  if (reportDirAbs) {
    fs.mkdirSync(reportDirAbs, { recursive: true });
    notePath = writeUniqueReport(reportDirAbs, `${date}${fileStamp ? ' ' + fileStamp : ''} Tag Organize Proposal - ${scope}`, renderProposal({ scope, date, clusters, excluded }));
  }
  return { clusters, outPath, notePath };
}

if (require.main === module) {
  const [cmd, ...rest] = process.argv.slice(2);
  // Flags whose value argument must not be mistaken for the vault target.
  const flagsWithValues = new Set(['--ops', '--max', '--from-recs', '--ids', '--run', '--report-dir', '--config', '--date', '--parent', '--children']);
  const target = rest.find((a) => !a.startsWith('--') && !flagsWithValues.has(rest[rest.indexOf(a) - 1]));
  const positionals = rest.filter((a, i) => !a.startsWith('--') && !flagsWithValues.has(rest[i - 1]));
  try {
    if (cmd === 'suggest-report-dir') {
      if (!target) throw Object.assign(new Error('usage: cli.js suggest-report-dir <vault>'), { usage: true });
      console.log(JSON.stringify(suggestReportDir(target), null, 2));
      process.exit(0);
    }
    if (cmd === 'set-report-dir') {
      const relpath = positionals[1];
      if (!target || !relpath) throw Object.assign(new Error('usage: cli.js set-report-dir <vault> <relpath>'), { usage: true });
      const r = setReportDir(target, relpath);
      console.error(`${r.created ? 'Created' : 'Updated'} ${r.configPath}`);
      process.exit(0);
    }
    if (cmd === 'set-hierarchy') {
      const parent = getFlagValue(rest, '--parent');
      const childrenRaw = getFlagValue(rest, '--children');
      if (!target || !parent || !childrenRaw) {
        throw Object.assign(new Error('usage: cli.js set-hierarchy <vault> --parent <Parent> --children <Child1,Child2,...>'), { usage: true });
      }
      const children = childrenRaw.split(',').map((s) => s.trim()).filter(Boolean);
      const r = setHierarchy(target, parent, children);
      console.error(`${r.created ? 'Created' : 'Updated'} ${r.configPath} — ${parent}: ${children.join(', ')}`);
      process.exit(0);
    }
    if (cmd === 'induce') {
      if (!target) throw Object.assign(new Error('usage: cli.js induce <vault> [--report-dir DIR]'), { usage: true });
      const { defaultsPath, configText, reportDirAbs, date, fileStamp } = resolveReportContext(target, rest);
      const dict = loadConfig({ defaultsPath, configText });
      const declaredParents = Object.keys(dict.hierarchy || {});
      const { clusters, outPath, notePath } = runInduce(target, { reportDirAbs, date, fileStamp, declaredParents, brands: dict.brands, tagOpts: { body: dict.bodyTags !== 'report' } });
      const byCat = { implement: 0, decide: 0, ignore: 0 };
      for (const c of clusters) byCat[c.category] = (byCat[c.category] || 0) + 1;
      console.error(`induce: ${clusters.length} candidate ${clusters.length === 1 ? 'family' : 'families'} proposed (implement ${byCat.implement} / decide ${byCat.decide} / ignore ${byCat.ignore}) -> ${outPath}`);
      if (notePath) console.error(`  proposal note: ${notePath}`);
      console.error('  review, then per approved cluster: cli.js set-hierarchy <vault> --parent <P> --children <C1,C2>');
      process.exit(0);
    }
    if (cmd === 'audit') {
      if (!target) throw Object.assign(new Error('usage: cli.js audit <vault> [--report-dir DIR] [--config FILE] [--date YYYY-MM-DD]'), { usage: true });
      const { defaultsPath, configText, reportDirAbs, date, fileStamp } = resolveReportContext(target, rest);
      const out = runAudit(target, { date, fileStamp, defaultsPath, configText, reportDirAbs });
      console.log(out.report);
      if (out.reportPath) console.error(`Report written to ${out.reportPath}`);
      // Report hierarchy config errors (never swallow them) — invalid entries were excluded.
      for (const e of out.hierarchyErrors || []) console.error(`hierarchy config: ${e}`);
      // Make the opt-in nest path discoverable; nest is NOT part of "apply all".
      if (out.nestRecommendations && out.nestRecommendations.length) {
        console.error(`\n${out.nestRecommendations.length} nest recommendation(s) (declared hierarchy). Review, then apply opt-in:`);
        for (const r of out.nestRecommendations) console.error(`  [${r.id}] ${r.from} -> ${r.to} (${r.notesAffected} notes)`);
        if (reportDirAbs) console.error(`  apply: cli.js plan <vault> --from-recs "${path.join(reportDirAbs, '.tag-manage-nest.json')}" --run ${out.runId} --ids <ids>`);
      }
      // Make the opt-in removal candidates discoverable; removal is destructive, NOT part of "apply all".
      if (out.removalRecommendations && out.removalRecommendations.length) {
        console.error(`\n${out.removalRecommendations.length} removal candidate(s) (numeric artifacts). Review each — a bare year could be intentional — then apply opt-in:`);
        for (const r of out.removalRecommendations) console.error(`  [${r.id}] remove ${r.from} (${r.notesAffected} notes)`);
        if (reportDirAbs) console.error(`  apply: cli.js plan <vault> --from-recs "${path.join(reportDirAbs, '.tag-manage-removals.json')}" --run ${out.runId} --ids <ids>`);
      }
      process.exit(0);
    }
    if (cmd === 'plan' || cmd === 'apply') {
      if (!target) throw Object.assign(new Error(`usage: cli.js ${cmd} <vault> (--ops <file.json> | --from-recs <file.json>) [--ids 1,3] [--max N]${cmd === 'apply' ? ' --write' : ''}`), { usage: true });
      const maxRaw = getFlagValue(rest, '--max');
      const massChangeThreshold = maxRaw ? parseInt(maxRaw, 10) : undefined;
      const write = cmd === 'apply' && rest.includes('--write');
      const fromRecs = getFlagValue(rest, '--from-recs');
      const { defaultsPath, configText, reportDirAbs, date, fileStamp } = resolveReportContext(target, rest);
      // One mode for the whole run: the validator's inventory, the mass-change count and the
      // transform must agree, or a body-only tag would pass the both-exist guard (#106).
      const tagOpts = { body: loadConfig({ defaultsPath, configText }).bodyTags !== 'report' };
      let ops;
      if (fromRecs) {
        const recsData = JSON.parse(fs.readFileSync(fromRecs, 'utf8'));
        const idsRaw = getFlagValue(rest, '--ids');
        const selection = idsRaw ? idsRaw.split(',').map((s) => parseInt(s.trim(), 10)) : 'all';
        // #129: check the whole file, not only the picked recs: a sidecar from another
        // audit means every positional ID in the user's report may point elsewhere.
        assertRunMatches(recsData, getFlagValue(rest, '--run'));
        const picked = selectRecs(recsData, selection);
        // Apply-boundary guard (Slice 2): validate the SELECTED rec objects against the live
        // inventory before flattening. Throws -> caught below -> ABORTED, exit 2, nothing written.
        // Validate `picked` (not the whole file) so a partial --ids apply is not aborted by an
        // unselected stale rec. Covers BOTH plan and apply (shared branch). The --ops path stays
        // unvalidated by design (bare ops carry no rec.source — the developer/test escape hatch).
        validateRecs(picked, buildInventory(readNotes(target), tagOpts));
        ops = picked.flatMap((r) => r.ops);
      } else {
        ops = loadOps(rest);
      }
      const res = applyToVault(target, ops, { write, massChangeThreshold, reportDirAbs, tagOpts });
      printPlan(res, write ? 'apply (WROTE)' : 'plan (dry-run, nothing written)');
      // After a successful --write apply, emit an after-changes report if --report-dir is set.
      if (write && res.wrote && reportDirAbs) {
        const afterOut = runAudit(target, { date, fileStamp, defaultsPath, configText, reportDirAbs, nameSuffix: ' - after changes', sameRun: res.changedCount > 0 });
        if (afterOut.reportPath) console.error(`After-changes report written to ${afterOut.reportPath}`);
      }
      process.exit(0);
    }
    console.error('usage: cli.js <audit|plan|apply> <vault> [--ops file.json] [--max N] [--write]');
    process.exit(1);
  } catch (e) {
    if (e.usage) { console.error(e.message); process.exit(1); }
    console.error(`ABORTED — ${e.message}`);
    process.exit(2); // guard violation (survival / mass-change): nothing written
  }
}
