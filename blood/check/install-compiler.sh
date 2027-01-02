#!/bin/sh
# Puts the Blood compiler in a folder, after checking that it is the archive we know, and what it
# needs to build a wasm module. For Ubuntu on x86-64, as on the build server:
#   sh blood/check/install-compiler.sh /tmp/blood
# In a workflow it also puts both on the PATH of the next steps.
set -eu
VERSION=0.0.30
SHA256=634709a5df3dcea0b6922ad6d48c426cfe92987f1457c4a13e678ab4915cf1ab
URL="https://github.com/anomalyco/blood/releases/download/v$VERSION/blood-$VERSION-linux-x86_64.tar.gz"
to=${1:?a folder for the compiler}

mkdir -p "$to"
curl --fail --silent --show-error --location --retry 5 --retry-all-errors -o "$to/blood.tar.gz" "$URL"
echo "$SHA256  $to/blood.tar.gz" | sha256sum --check
tar -xzf "$to/blood.tar.gz" -C "$to"
rm "$to/blood.tar.gz"
bin=$(dirname "$(find "$to" -name blood -type f | head -1)")
"$bin/blood" --version
echo "$bin" >> "${GITHUB_PATH:-/dev/null}"

# The linker for wasm comes in a package of its own, for the version of Clang that is installed.
if ! command -v wasm-ld > /dev/null; then
  clang=$(ls /usr/bin | grep -oE '^clang-[0-9]+$' | sort -t- -k2 -n | tail -1 | cut -d- -f2)
  # A mirror that hangs would take the whole job with it.
  sudo timeout 120 apt-get update -qq || true
  sudo timeout 300 apt-get install -y -qq "lld-$clang" > /dev/null
  echo "/usr/lib/llvm-$clang/bin" >> "${GITHUB_PATH:-/dev/null}"
fi
