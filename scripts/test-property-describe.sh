#!/usr/bin/env bash
# scripts/test-property-describe.sh
#
# Spec assertions for skills/property-describe/SKILL.md and the shared recipe it
# leans on. Born from issue #144 (v0.6.0 live run on a throwaway vault,
# 2026-12-10): a fresh executor hit five gaps in the instructions.
#
#   1. Step 5 named only recipe (b); a note without `description` needs (c).
#   2. A `description: TBD` write modifies the note, but only "described" files
#      got tag and callout, and TBD rows were not in the preview.
#   3. Recipe (d) assumed a `tags:` field exists; nothing said how to create one.
#   4. Recipe (g) "runs after inserts" read as binding on every skill; only
#      property-enrich calls it, and describe's Boundaries forbid reordering.
#   5. Step 5 stated the quoting rule twice.
#   3b. (CodeRabbit on PR #150) Recipe (d) tested only a plain `tags:` line, so a
#       note with `"tags": [X]` went to recipe (c), which replaced X via recipe (b).
#
# Exit 0 on PASS, 1 if any assertion fails.
set -u
REPO_ROOT="$(cd "$(dirname "$0")/.." && pwd)"
SKILL="${REPO_ROOT}/skills/property-describe/SKILL.md"
EDITS="${REPO_ROOT}/references/yaml-edits.md"
PASS=0; FAIL=0
ok()   { echo "  PASS: $*"; PASS=$((PASS+1)); }
fail() { echo "  FAIL: $*"; FAIL=$((FAIL+1)); }
[ -f "$SKILL" ] && [ -f "$EDITS" ] || { echo "FAIL: $SKILL or $EDITS missing"; exit 1; }
step5=$(grep -E '^5\. \*\*Write\*\*' "$SKILL")
step6=$(grep -E '^6\. \*\*Skill Log\*\*' "$SKILL")
preview=$(grep -E '^4\. \*\*Preview\*\*' "$SKILL")

echo "[1] step 5 names both recipes"
echo "$step5" | grep -qF 'recipe (b)' && echo "$step5" | grep -qF 'recipe (c)' \
  && ok "recipe (b) to replace, recipe (c) to add" || fail "step 5 does not name recipe (c) for a missing field"

echo "[2] TBD writes are previewed and traced"
echo "$preview" | grep -qF 'TBD' && ok "preview lists the TBD rows" || fail "TBD rows not in the preview"
echo "$step6" | grep -qF 'TBD' && ok "TBD notes get tag and callout" || fail "step 6 traces only described files"

echo "[3] recipe (d) creates a missing tags field"
grep -qF 'If the frontmatter has no `tags:` line' "$EDITS" \
  && ok "recipe (d) covers a note without tags" || fail "recipe (d) assumes tags: exists"

echo "[3b] recipe (d) matches quoted tags keys (CodeRabbit on #150)"
recd=$(awk '/^## Recipe \(d\)/{f=1;next} /^## Recipe \(e\)/{f=0} f' "$EDITS")
echo "$recd" | grep -qF '"tags":' && echo "$recd" | grep -qF "'tags':" \
  && ok "recipe (d) names the quoted key forms" || fail "recipe (d) checks only a plain tags: line"
echo "$recd" | grep -qF "recipe (b)'s key forms" \
  && ok "existence test uses recipe (b)'s key forms" || fail "existence test does not reuse recipe (b)'s key forms"
echo "$recd" | grep -qF '.rstrip() == '"'"'tags:'"'"'' \
  && fail "block start still matched as plain tags: only" || ok "block start not plain-only"

echo "[4] recipe (g) scope"
grep -qF 'runs only in a skill that names it' "$EDITS" \
  && ok "recipe (g) is opt-in per skill" || fail "recipe (g) still reads as binding on every insert"
grep -qF 'does not reorder' "$SKILL" \
  && ok "describe says it does not reorder" || fail "describe silent on recipe (g)"

echo "[5] quoting rule stated once in step 5"
n=$(echo "$step5" | grep -o 'apostrophe' | wc -l | tr -d ' ')
[ "$n" -le 1 ] && ok "quoting rule once ($n)" || fail "quoting rule stated $n times in step 5"

echo "PASS=$PASS FAIL=$FAIL"
[ "$FAIL" -eq 0 ]
