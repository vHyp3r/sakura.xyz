#!/usr/bin/env bash
# Checks the client against a stub catalog. JDK only: no Gradle, no Maven,
# no network, no database, no display.
set -uo pipefail
cd "$(dirname "$0")"

JAVA="${JAVA:-java}"
JAVAC="${JAVAC:-javac}"

./build.sh || { echo "FAIL the client did not build"; exit 1; }

WORK="${TMPDIR:-/tmp}/sakura-hook-test.$$"
mkdir -p "$WORK/stub"
STUB_PID=""
trap '[ -n "$STUB_PID" ] && kill "$STUB_PID" 2>/dev/null; rm -rf "$WORK"' EXIT

"$JAVAC" --release 17 -d "$WORK/stub" test/StubCatalog.java \
  || { echo "FAIL the stub catalog did not compile"; exit 1; }
"$JAVA" -cp "$WORK/stub" StubCatalog > "$WORK/stub.out" 2>&1 &
STUB_PID=$!

# The stub prints the port it chose, so two runs never fight over one port.
PORT=""
for _ in $(seq 1 100); do
  PORT=$(sed -n 's/^port=//p' "$WORK/stub.out" 2>/dev/null | head -n1)
  [ -n "$PORT" ] && break
  sleep 0.1
done
if [ -z "$PORT" ]; then
  echo "FAIL the stub catalog did not start"
  cat "$WORK/stub.out"
  exit 1
fi
API="http://127.0.0.1:$PORT"

PASS=0
FAIL=0
pass() { echo "ok   $1"; PASS=$((PASS + 1)); }
fail() {
  echo "FAIL $1"
  shift
  for line in "$@"; do echo "     $line"; done
  FAIL=$((FAIL + 1))
}

# A home folder with an empty pack folder, so nothing ever touches the real one.
new_home() { mkdir -p "$1/mods"; }

# Runs the client against the stub. Sets OUT to everything it printed and CODE to
# the exit status.
run() {
  local home="$1"
  shift
  OUT=$(SAKURA_HOOK_HOME="$home" "$JAVA" -jar dist/SakuraHook.jar --api "$API" "$@" 2>&1)
  CODE=$?
}

echo "catalog on $API"

# A real pack for the chosen game installs.
H="$WORK/good"
new_home "$H"
run "$H" --install good1 --dir "$H/mods"
if [ "$CODE" -eq 0 ] && printf '%s' "$OUT" | grep -q 'Installed Good Pack'; then
  pass "a good Java pack installs"
else
  fail "a good Java pack installs" "exit=$CODE" "$OUT"
fi
if [ "$(ls "$H/mods" | wc -l)" -eq 1 ]; then
  pass "the good pack is in the folder"
else
  fail "the good pack is in the folder" "$(ls -A "$H/mods")"
fi

# A Bedrock pack carries manifest.json instead, and installs for its own target.
H="$WORK/bedrock"
new_home "$H"
run "$H" --install bed1 --target bedrock --dir "$H/mods"
if [ "$CODE" -eq 0 ] && printf '%s' "$OUT" | grep -q 'Installed Bedrock Pack'; then
  pass "a good Bedrock pack installs for the bedrock target"
else
  fail "a good Bedrock pack installs for the bedrock target" "exit=$CODE" "$OUT"
fi
if [ "$(ls "$H/mods"/*.mcpack 2>/dev/null | wc -l)" -eq 1 ]; then
  pass "the bedrock pack lands as a .mcpack file"
else
  fail "the bedrock pack lands as a .mcpack file" "$(ls -A "$H/mods")"
fi

# A Java archive offered for the Bedrock target has no manifest.json.
H="$WORK/javaonsbedrock"
new_home "$H"
run "$H" --install good1 --target bedrock --dir "$H/mods"
if [ "$CODE" -eq 1 ] && printf '%s' "$OUT" | grep -q 'not a Bedrock pack: it has no manifest.json'; then
  pass "a Java pack is refused for the bedrock target"
else
  fail "a Java pack is refused for the bedrock target" "exit=$CODE" "$OUT"
fi
if [ -z "$(ls -A "$H/mods")" ]; then
  pass "the Java pack for bedrock leaves no file"
else
  fail "the Java pack for bedrock leaves no file" "$(ls -A "$H/mods")"
fi

# An archive without pack.mcmeta would show nothing in the game.
H="$WORK/nometa"
new_home "$H"
run "$H" --install nometa --dir "$H/mods"
if [ "$CODE" -eq 1 ] && printf '%s' "$OUT" | grep -q 'no pack.mcmeta at the top level'; then
  pass "a download without pack.mcmeta is refused"
else
  fail "a download without pack.mcmeta is refused" "exit=$CODE" "$OUT"
fi
if [ -z "$(ls -A "$H/mods")" ] && [ ! -f "$H/installed.txt" ]; then
  pass "the refused download leaves no file and no history line"
else
  fail "the refused download leaves no file and no history line" "$(ls -A "$H/mods")"
fi

# The catalog says the pack is larger than what arrived.
H="$WORK/size"
new_home "$H"
run "$H" --install shorts --target bedrock --dir "$H/mods"
if [ "$CODE" -eq 1 ] && printf '%s' "$OUT" | grep -q 'The catalog says Short Pack is'; then
  pass "a size that does not match the catalog is refused"
else
  fail "a size that does not match the catalog is refused" "exit=$CODE" "$OUT"
fi
if [ -z "$(ls -A "$H/mods")" ]; then
  pass "the size mismatch leaves no file"
else
  fail "the size mismatch leaves no file" "$(ls -A "$H/mods")"
fi

# The server promises a longer file than it sends.
H="$WORK/cut"
new_home "$H"
run "$H" --install trunc --target bedrock --dir "$H/mods"
if [ "$CODE" -eq 1 ] && printf '%s' "$OUT" | grep -q 'The download stopped early'; then
  pass "a cut-off download is refused"
else
  fail "a cut-off download is refused" "exit=$CODE" "$OUT"
fi
if [ -z "$(ls -A "$H/mods")" ]; then
  pass "the cut-off download leaves no file"
else
  fail "the cut-off download leaves no file" "$(ls -A "$H/mods")"
fi

# An update moves the history line to the new file and removes the old one.
H="$WORK/update"
new_home "$H"
printf 'sakura-pack\n' > "$H/mods/Old Pack.zip"
printf '2020-01-01T00:00:00Z  java  %s/mods/Old Pack.zip  Old Pack  old1  %s\n' "$H" "$API" \
  > "$H/installed.txt"
run "$H" --update 1
if [ "$CODE" -eq 0 ] && printf '%s' "$OUT" | grep -q 'Removed the old file'; then
  pass "an update removes the old file"
else
  fail "an update removes the old file" "exit=$CODE" "$OUT"
fi
if [ "$(grep -c . "$H/installed.txt")" -eq 1 ] && grep -q 'old pack-old1.zip' "$H/installed.txt"; then
  pass "the history keeps one line and it names the new file"
else
  fail "the history keeps one line and it names the new file" "$(cat "$H/installed.txt")"
fi
if [ ! -e "$H/mods/Old Pack.zip" ] && [ -f "$H/mods/old pack-old1.zip" ]; then
  pass "one pack file stays in the folder"
else
  fail "one pack file stays in the folder" "$(ls -A "$H/mods")"
fi

# A failed update must leave the history exactly as it was.
H="$WORK/updatefail"
new_home "$H"
printf 'sakura-pack\n' > "$H/mods/Trunc Pack.zip"
printf '2020-01-01T00:00:00Z  bedrock  %s/mods/Trunc Pack.zip  Trunc Pack  trunc  %s\n' "$H" "$API" \
  > "$H/installed.txt"
BEFORE=$(cksum "$H/installed.txt")
run "$H" --update 1
AFTER=$(cksum "$H/installed.txt")
if [ "$CODE" -eq 1 ] && printf '%s' "$OUT" | grep -q 'The download stopped early'; then
  pass "a failed update reports the reason"
else
  fail "a failed update reports the reason" "exit=$CODE" "$OUT"
fi
if [ "$BEFORE" = "$AFTER" ]; then
  pass "a failed update leaves the history byte-identical"
else
  fail "a failed update leaves the history byte-identical" "before: $BEFORE" "after:  $AFTER"
fi
if [ "$(ls "$H/mods" | wc -l)" -eq 1 ] && [ -f "$H/mods/Trunc Pack.zip" ]; then
  pass "a failed update keeps the pack file that was there"
else
  fail "a failed update keeps the pack file that was there" "$(ls -A "$H/mods")"
fi
# The download uses a .part file in the pack folder and the history rewrite uses a
# .tmp file beside installed.txt. Both must be gone after a failure.
LEFTOVERS=$(find "$H/mods" "$H" -maxdepth 1 -type f \( -name '*.part' -o -name '*.tmp' \) 2>/dev/null)
if [ -z "$LEFTOVERS" ]; then
  pass "a failed update leaves no .part or .tmp file behind"
else
  fail "a failed update leaves no .part or .tmp file behind" "$LEFTOVERS"
fi

echo
echo "$PASS passed, $FAIL failed."
[ "$FAIL" -eq 0 ] || exit 1
