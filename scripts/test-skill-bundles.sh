#!/usr/bin/env bash
# scripts/test-skill-bundles.sh
#
# Every skill folder must work on its own (issue #148). `npx skills add`
# (skills.sh) installs only skills/<name>/; nothing at the repo root comes
# along, ${CLAUDE_PLUGIN_ROOT} is unset and hooks/ is not installed.
#
# This suite simulates that installer: it copies each skill folder alone into
# a temp dir and checks that everything the skill names at run time is there.
#
#   [1] the committed copies match their sources (sync-skill-bundles.js --check)
#   [2] no skill folder still points at the repo root
#       (${CLAUDE_PLUGIN_ROOT}, ../../, ../../../scripts)
#   [3] each copied-alone skill passes its own bundle guard (verify-bundle.sh)
#   [4] every references/ or scripts/ path its markdown names exists in the copy
#   [5] every relative require() in the copied .js files resolves inside the copy
#   [6] every SKILL.md runs the bundle guard before its first write
#   [9] the guard recognises the plugin layout without CLAUDE_PLUGIN_ROOT
#
# Exit 0 on PASS, 1 if any assertion fails.
set -u
REPO_ROOT="$(cd "$(dirname "$0")/.." && pwd)"
PASS=0; FAIL=0
ok()   { echo "  PASS: $*"; PASS=$((PASS+1)); }
fail() { echo "  FAIL: $*"; FAIL=$((FAIL+1)); }
TMP="$(mktemp -d)"; trap 'rm -rf "$TMP"' EXIT

echo "[1] copies match their sources"
if out=$(node "$REPO_ROOT/scripts/sync-skill-bundles.js" --check 2>&1); then ok "bundles in sync"
else fail "bundle drift: $out"; fi

echo "[2] no pointer to the repo root inside a skill folder"
hits=$(grep -rnE '\$\{CLAUDE_PLUGIN_ROOT\}|\.\./\.\./' "$REPO_ROOT"/skills/*/SKILL.md \
  "$REPO_ROOT"/skills/*/references "$REPO_ROOT"/skills/*/scripts 2>/dev/null \
  | grep -v '/tests/' | grep -v '__pycache__' || true)
[ -z "$hits" ] && ok "no root pointers" || fail "root pointers left:
$hits"

for d in "$REPO_ROOT"/skills/*/; do
  name=$(basename "$d")
  # The installer leaves out .git, __pycache__ and metadata.json; tests/ are
  # copied but irrelevant, so drop them to keep the simulation strict.
  mkdir -p "$TMP/$name"
  (cd "$d" && tar --exclude='__pycache__' --exclude='metadata.json' --exclude='./tests' -cf - .) \
    | (cd "$TMP/$name" && tar -xf -)
  echo "[3-6] $name (copied alone)"

  if out=$(env -u CLAUDE_PLUGIN_ROOT bash "$TMP/$name/scripts/verify-bundle.sh" 2>&1); then
    ok "$name: bundle guard passes"
  else fail "$name: bundle guard: $out"; fi

  missing=""
  while IFS= read -r p; do
    [ -z "$p" ] && continue
    case "$p" in scripts/test-*|scripts/lib/skill-sets.sh) continue ;; esac  # dev-only test harness
    [ -e "$TMP/$name/$p" ] || missing="$missing $p"
  done < <(cat "$TMP/$name/SKILL.md" $(find "$TMP/$name/references" -name '*.md' 2>/dev/null) \
           | grep -oE '(references|scripts)/[A-Za-z0-9_./-]*[A-Za-z0-9]' \
           | grep -E '\.(md|js|sh|py|json)$' | sort -u)
  [ -z "$missing" ] && ok "$name: every named path resolves" || fail "$name: missing in copy:$missing"

  # Static: every relative require() in a copied .js file must land on a file
  # inside the copy. (Loading the entry points would run their main.)
  badreq=$(node -e '
    const fs=require("fs"),path=require("path");const root=process.argv[1];const bad=[];
    const walk=d=>{for(const e of fs.readdirSync(d,{withFileTypes:true})){const f=path.join(d,e.name);
      if(e.isDirectory()){if(e.name!=="tests")walk(f);continue}
      if(!f.endsWith(".js"))continue;
      for(const m of fs.readFileSync(f,"utf8").matchAll(/require\(\s*["'"'"'](\.{1,2}\/[^"'"'"']+)["'"'"']\s*\)/g)){
        let t=path.resolve(path.dirname(f),m[1]);
        if(!fs.existsSync(t)&&!fs.existsSync(t+".js"))bad.push(path.relative(root,f)+" -> "+m[1]);
        else if(!path.resolve(fs.existsSync(t)?t:t+".js").startsWith(root+path.sep))bad.push(path.relative(root,f)+" -> "+m[1]+" (outside the skill)");
      }}};
    walk(root);console.log(bad.join("\n"));' "$TMP/$name")
  [ -z "$badreq" ] && ok "$name: every require resolves inside the copy" || fail "$name: requires that leave or miss:
$badreq"

  cwd=$(grep -nE '(node|python3|bash) +"?(\./)?(scripts/|\.\.\./)' "$TMP/$name/SKILL.md" || true)
  [ -z "$cwd" ] && ok "$name: no script call relative to the working directory" || fail "$name: script calls that depend on the working directory:
$cwd"

  out=$(env -u CLAUDE_PLUGIN_ROOT bash "$TMP/$name/scripts/verify-bundle.sh" 2>&1)
  echo "$out" | grep -qF "SKILL_DIR=$(cd "$TMP/$name" && pwd)" \
    && ok "$name: guard names the skill folder" || fail "$name: guard does not print SKILL_DIR=<folder>"

  grep -qF 'scripts/verify-bundle.sh' "$TMP/$name/SKILL.md" \
    && ok "$name: SKILL.md runs the bundle guard" || fail "$name: SKILL.md has no bundle guard"
done

echo "[7] sync notices a copy whose manifest entry was removed"
R="$TMP/repo"; mkdir -p "$R"
(cd "$REPO_ROOT" && tar --exclude='./.git' --exclude='__pycache__' -cf - ./scripts ./references ./skills) | (cd "$R" && tar -xf -)
python3 - "$R/scripts/skill-bundle.json" <<'PY'
import json,sys
p=sys.argv[1]; d=json.load(open(p)); d["skills"]["property-describe"].remove("references/trash-concept.md"); json.dump(d,open(p,"w"))
PY
if node "$R/scripts/sync-skill-bundles.js" --check >/dev/null 2>&1; then fail "orphan copy not reported"
else ok "orphan copy reported"; fi
node "$R/scripts/sync-skill-bundles.js" --write >/dev/null 2>&1
[ ! -e "$R/skills/property-describe/references/trash-concept.md" ] && ok "--write removes the orphan copy" || fail "--write left the orphan copy"

echo "[8] sync never overwrites a file it did not generate"
printf 'own file\n' > "$R/skills/property-describe/references/own.md"
python3 - "$R/scripts/skill-bundle.json" <<'PY'
import json,sys
p=sys.argv[1]; d=json.load(open(p)); d["skills"]["property-describe"].append("references/own.md"); json.dump(d,open(p,"w"))
PY
printf 'root version\n' > "$R/references/own.md"
if node "$R/scripts/sync-skill-bundles.js" --write >/dev/null 2>&1; then fail "--write overwrote a hand-written file"
else grep -q 'own file' "$R/skills/property-describe/references/own.md" && ok "--write refuses and keeps the hand-written file" || fail "hand-written file changed"; fi

echo "[9] the guard tells plugin from copy by the folder layout (CLAUDE_PLUGIN_ROOT never reaches Bash)"
# Measured 2026-12-15: inside a plugin run, Claude Code substitutes ${CLAUDE_SKILL_DIR} in the
# SKILL.md text but exports neither it nor CLAUDE_PLUGIN_ROOT to Bash. So the env var alone
# reports "not a plugin" in every real plugin run.
for d in "$REPO_ROOT"/skills/*/; do
  name=$(basename "$d")
  out=$(env -u CLAUDE_PLUGIN_ROOT bash "$REPO_ROOT/skills/$name/scripts/verify-bundle.sh" 2>&1)
  echo "$out" | grep -q '^NOTE: not running as a Claude Code plugin' \
    && fail "$name: plugin layout reported as not a plugin" || ok "$name: plugin layout recognised without the env var"
  out=$(env -u CLAUDE_PLUGIN_ROOT bash "$TMP/$name/scripts/verify-bundle.sh" 2>&1)
  echo "$out" | grep -q '^NOTE: not running as a Claude Code plugin' \
    && ok "$name: copied-alone folder still gets the note" || fail "$name: copied-alone folder lost the note"
done

echo "PASS=$PASS FAIL=$FAIL"
[ "$FAIL" -eq 0 ]
