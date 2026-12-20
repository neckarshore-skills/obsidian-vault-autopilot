#!/usr/bin/env bash
# CI bridge: the pre-write snapshot (planning #1642). The node:test suites cover the snapshot
# itself and the Node writers that take it in code; the loop below covers the skills whose
# writes the model makes (mv, Write, Edit), where the instruction in SKILL.md is the only call.
# Explicit *.test.js glob: on Node v26 `node --test <dir>/` is resolved as a module.
set -euo pipefail
cd "$(dirname "$0")/.."
node --test tests/vault-snapshot/*.test.js

# Contract, derived: every skill takes the snapshot, so a skill added tomorrow is covered.
fail=0; n=0
for f in skills/*/SKILL.md; do
  s=$(basename "$(dirname "$f")"); n=$((n+1))
  grep -qF 'node "${CLAUDE_SKILL_DIR}/scripts/vault-snapshot.js" take "<vault>" --skill '"$s" "$f" \
    || { echo "FAIL: $f does not take the snapshot before its first write"; fail=1; }
  # inbox-sort, note-rename and property-enrich repair, fill and delete before their preview,
  # so a snapshot tied to the user's yes would come too late.
  grep -qF "That includes writes before the preview or the user's yes" "$f" \
    || { echo "FAIL: $f does not say that writes before the preview need the snapshot too"; fail=1; }
  [ -f "skills/$s/scripts/vault-snapshot.js" ] || { echo "FAIL: $s carries no copy of vault-snapshot.js"; fail=1; }
done
# Pinned: the skills whose workflow writes before the preview, with the reminder in that step.
for s in inbox-sort note-rename property-enrich; do
  grep -qF 'take the snapshot right before its first write (see "Snapshot before writing")' "skills/$s/SKILL.md" \
    || { echo "FAIL: $s lost the snapshot reminder in its first writing step"; fail=1; }
done
# Floor: an empty or shrunken loop must not pass (11 skills on 2026-12-20).
[ "$n" -ge 11 ] || { echo "FAIL: only $n skills found, expected at least 11"; fail=1; }

# Contract, derived: a script in a skill that writes, moves or removes files takes the snapshot
# in code. Excluded: the snapshot script itself, whose writes go to its own store.
w=0
while IFS= read -r js; do
  [ "$(basename "$js")" = vault-snapshot.js ] && continue
  w=$((w+1))
  grep -q 'snapshotBeforeWrite(' "$js" || { echo "FAIL: $js writes files without snapshotBeforeWrite()"; fail=1; }
done < <(grep -lrE 'fs\.(promises\.)?(writeFile|appendFile|rename|rm|unlink|copyFile|cp)(Sync)?\(' skills/*/scripts --include='*.js')
[ "$w" -ge 6 ] || { echo "FAIL: only $w writing scripts found, expected at least 6"; fail=1; }

[ "$fail" -eq 0 ] && echo "PASS: all $n skills take the pre-write snapshot, $w writing scripts take it in code"
exit "$fail"
