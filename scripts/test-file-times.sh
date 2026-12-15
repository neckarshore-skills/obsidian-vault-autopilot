#!/usr/bin/env bash
# Assertions for scripts/file-times.sh (issue #142): a write keeps the note's real
# creation time and its honest modification time. Measured premise (APFS, 2026-12-10):
# the Edit tool, sed -i and perl -pi create a new inode (birthtime -> now); an
# in-place Python write keeps it.
set -u
REPO_ROOT="$(cd "$(dirname "$0")/.." && pwd)"
FT="${REPO_ROOT}/scripts/file-times.sh"
PASS=0; FAIL=0
ok()   { echo "  PASS: $*"; PASS=$((PASS+1)); }
fail() { echo "  FAIL: $*"; FAIL=$((FAIL+1)); }
[ -x "$FT" ] || { echo "FAIL: $FT missing or not executable"; exit 1; }
if [ "$(uname)" != "Darwin" ]; then
  out=$("$FT" capture "$0") && ok "capture runs off macOS ($out)" || fail "capture off macOS"
  echo "PASS=$PASS FAIL=$FAIL (birthtime restore is macOS-only)"; [ "$FAIL" -eq 0 ]; exit
fi
T=$(mktemp -d); trap 'rm -rf "$T"' EXIT
birth() { stat -f %B "$1"; }; mtime() { stat -f %m "$1"; }
mk() { printf 'a\n' > "$1"; touch -t "$2" "$1"; }

echo "[1] capture"
mk "$T/c.md" 202401100930.00
[ "$("$FT" capture "$T/c.md")" = "$(birth "$T/c.md")" ] && ok "capture prints the birthtime epoch" || fail "capture output"

echo "[2] a new-inode write (sed -i) is restored, mtime stays the write time"
mk "$T/s.md" 202401100930.00; b0=$("$FT" capture "$T/s.md")
sleep 1; sed -i '' 's/a/b/' "$T/s.md"; m1=$(mtime "$T/s.md")
"$FT" restore "$T/s.md" "$b0" >/dev/null
[ "$(birth "$T/s.md")" = "$b0" ] && ok "birthtime back to the pre-write value" || fail "birthtime $(birth "$T/s.md") != $b0"
[ "$(mtime "$T/s.md")" = "$m1" ] && ok "mtime is the write time, not moved into the past" || fail "mtime $(mtime "$T/s.md") != $m1"

echo "[3] an in-place write needs nothing"
mk "$T/p.md" 202401100930.00; b0=$("$FT" capture "$T/p.md")
python3 -c "import sys;p=sys.argv[1];open(p,'a').write('b\n')" "$T/p.md"; m1=$(mtime "$T/p.md")
out=$("$FT" restore "$T/p.md" "$b0")
[ "$(birth "$T/p.md")" = "$b0" ] && [ "$(mtime "$T/p.md")" = "$m1" ] && ok "unchanged ($out)" || fail "in-place write was touched"

echo "[4] YAML created on an earlier day wins over a later birthtime"
mk "$T/y.md" 202405050930.00; b0=$("$FT" capture "$T/y.md")
sed -i '' 's/a/b/' "$T/y.md"
"$FT" restore "$T/y.md" "$b0" 2024-01-10 >/dev/null
[ "$(date -r "$(birth "$T/y.md")" +%Y-%m-%d)" = 2024-01-10 ] && ok "birthtime moved to created 2024-01-10" || fail "birthtime $(date -r "$(birth "$T/y.md")")"

echo "[5] YAML created on the same day keeps the real time of day"
mk "$T/d.md" 202401100930.00; b0=$("$FT" capture "$T/d.md")
sed -i '' 's/a/b/' "$T/d.md"
"$FT" restore "$T/d.md" "$b0" 2024-01-10 >/dev/null
[ "$(birth "$T/d.md")" = "$b0" ] && ok "09:30 kept, not 00:00" || fail "birthtime $(date -r "$(birth "$T/d.md")")"

echo "[6] bad input fails closed"
"$FT" restore "$T/d.md" notanumber >/dev/null 2>&1 && fail "accepted a non-numeric epoch" || ok "non-numeric epoch refused"
"$FT" restore "$T/missing.md" 1704875400 >/dev/null 2>&1 && fail "accepted a missing file" || ok "missing file refused"

echo "[7] mtime keeps its fractional seconds"
mk "$T/n.md" 202401100930.00; b0=$("$FT" capture "$T/n.md")
sed -i '' 's/a/b/' "$T/n.md"
python3 -c "import os,sys;os.utime(sys.argv[1],ns=(1733850000123456789,1733850000123456789))" "$T/n.md"
mf=$(stat -f %Fm "$T/n.md")
"$FT" restore "$T/n.md" "$b0" >/dev/null
[ "$(stat -f %Fm "$T/n.md")" = "$mf" ] && ok "mtime $mf kept to the nanosecond" || fail "mtime $(stat -f %Fm "$T/n.md") != $mf"

echo "[8] times inside the repeated daylight-saving hour survive (Europe/Berlin, 2024-10-27)"
# 02:30 occurs twice that night; 1729992600 is the second one (CET, 01:30 UTC).
# birthtime target in the repeated hour, mtime later
mk "$T/w.md" 202401100930.00; sed -i '' 's/a/b/' "$T/w.md"
TZ=Europe/Berlin "$FT" restore "$T/w.md" 1729992600 >/dev/null
[ "$(birth "$T/w.md")" = 1729992600 ] && ok "birthtime in the repeated hour restored exactly" || fail "birthtime $(birth "$T/w.md") != 1729992600"
mk "$T/v.md" 202401100930.00; b0=$("$FT" capture "$T/v.md"); sed -i '' 's/a/b/' "$T/v.md"
python3 -c "import os,sys;os.utime(sys.argv[1],(1729992600,1729992600))" "$T/v.md"
TZ=Europe/Berlin "$FT" restore "$T/v.md" "$b0" >/dev/null
[ "$(mtime "$T/v.md")" = 1729992600 ] && ok "mtime in the repeated hour kept exactly" || fail "mtime $(mtime "$T/v.md") != 1729992600"

echo "PASS=$PASS FAIL=$FAIL"
[ "$FAIL" -eq 0 ]
