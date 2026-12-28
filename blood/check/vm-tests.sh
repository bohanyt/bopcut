#!/bin/sh
# Runs the interface tests in the compiler's own VM, on a computer without a C compiler:
#   sh blood/check/vm-tests.sh [test files, for example editor/menu_tests.blood]
#
# The VM refuses two calls of the standard library that the toolkit makes, so this tests a twin of
# the workspace, in check/vm/:
#   std.sync.next_unique_id()  answers 1 (it only tells windows and versions of a value apart)
#   std.text.reserve(..)       is left out (a hint for speed)
# pkg/ itself, which the .wasm is built from, stays as it is. The VM can't run exports_tests either.
# BLOOD names the compiler when it is not on the PATH. BLOOD_DB is where it keeps its results; it
# has to be outside the repository.
set -eu
cd "$(dirname "$0")/.."
BLOOD=${BLOOD:-blood}
export BLOOD_DB="${BLOOD_DB:-${TMPDIR:-/tmp}/blood-vm-tests}"
mkdir -p check/vm
for part in clock tempo project picture timeline editor; do
  rm -rf "check/vm/$part"
  cp -r "$part" check/vm/
  # The other packages run their own tests.
  [ "$part" = editor ] || find "check/vm/$part" -name '*_tests.blood' -delete
done
printf 'Workspace { members: ["clock", "tempo", "project", "timeline", "picture", "editor", "pkg/**"], toolchain: "0.0.25" }\n' > check/vm/workspace.blood
# The toolkit's twin is only made again when pkg/ is newer than it.
if [ ! -s check/vm/changed.txt ] || [ -n "$(find pkg -newer check/vm/changed.txt -type f | head -1)" ]; then
  rm -rf check/vm/pkg
  cp -r pkg check/vm/
  grep -rl 'std\.sync\.next_unique_id()' check/vm/pkg/ui --include=*.blood | xargs sed -i 's/std\.sync\.next_unique_id()/1u64/g'
  grep -rl 'std\.text\.reserve(' check/vm/pkg/ui --include=*.blood | xargs sed -i '/^ *std\.text\.reserve(mut [^;]*)$/d'
  diff -r pkg check/vm/pkg > check/vm/changed.txt || true
fi
echo "toolkit lines changed in the twin: $(grep -c '^<' check/vm/changed.txt)"
cd check/vm
[ $# -gt 0 ] || set -- $(ls editor/*_tests.blood | grep -v exports_tests)
"$BLOOD" test "$@" --engine vm
