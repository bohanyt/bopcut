#!/bin/sh
# Builds the module and runs every check of the host against it:
#   sh blood/web/host/tests/run.sh
# Needs the Blood compiler with Clang and wasm-ld (check/install-compiler.sh), and Node 20 or newer.
# BLOOD_DB has to name a folder outside the repository. Every stage runs even when one before it
# failed, so that one run shows all there is to fix; the last line says how many failed.
set -u
cd "$(dirname "$0")/../../.."
out=web/host/tests/out
mkdir -p "$out"
failed=0
stage() {
	name=$1
	shift
	echo
	echo "=== $name"
	if "$@"; then echo "--- ok: $name"; else
		echo "--- FAILED: $name"
		failed=$((failed + 1))
	fi
}
build() { blood build "$1" --cdylib --target wasm32-unknown-unknown -o "$2"; }
crash_in_vm() {
	CORE_WASM=$out/core-check.wasm node web/host/tests/crash-sample.mjs "$out/crash.json" || return 1
	node web/host/crash-test.mjs "$out/crash.json" --forced > core/crash_tests.blood || return 1
	blood test core/crash_tests.blood --engine vm
	code=$?
	rm -f core/crash_tests.blood
	return $code
}

stage "check the packages" blood check clock project core
stage "build the module that ships" build core.wasm.root "$out/core.wasm"
stage "build the module for checks" build core.wasm.check_root "$out/core-check.wasm"
stage "what the two modules export" node web/host/tests/exports.mjs "$out/core.wasm" "$out/core-check.wasm"
stage "the host on the stand-in" env CORE_WASM= TRAPS=1000 node --test "web/host/tests/*.test.mjs"
stage "the host on the real module" env CORE_WASM=$out/core-check.wasm node --test "web/host/tests/*.test.mjs"
stage "a crash file plays in the VM" crash_in_vm
stage "the tests of core and project" blood test core project
echo
echo "=== $failed stage(s) failed"
[ "$failed" -eq 0 ]
