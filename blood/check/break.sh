#!/bin/sh
# Breaks a rule on purpose, to see that the random runs notice: `finish` of `timeline` no longer looks whether
# clips lie on each other. The line is found by its text. Fails when it is not there. For a build server:
#   sh check/break.sh
set -eu
file="$(dirname "$0")/../timeline/finish.blood"
sed '0,/^    check_room(s, w)?$/{//d}' "$file" > "$file.broken"
if cmp -s "$file" "$file.broken"; then
  rm "$file.broken"
  echo "BREAK DID NOTHING: finish.blood has no line \"    check_room(s, w)?\""
  exit 1
fi
mv "$file.broken" "$file"
