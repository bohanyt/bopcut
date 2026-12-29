#!/bin/sh
# Builds the module and runs every check of the host and of the server against it:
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

# The checks that force no trap, by their names: the module that ships has no call for that.
NO_TRAP="opens, changes|damaged or too new|two hosts and a log|loads again, and sent|newer format|40 times|16 MB file opens|without memory grown"

FEATURES=$(node check/features.mjs --names) || FEATURES=
stage "the list of feature packages" node check/features.mjs --check
stage "check the packages" blood check tempo project feature core corecheck $FEATURES
stage "build the module that ships" build core.wasm.root "$out/core.wasm"
stage "build the module of the checks" build corecheck.wasm.root "$out/core-check.wasm"
stage "what the two modules export" node web/host/tests/exports.mjs "$out/core.wasm" "$out/core-check.wasm"
stage "the host on the stand-in" env CORE_WASM= TRAPS=1000 node --test "web/host/tests/*.test.mjs"
stage "the host on the module that ships" env CORE_WASM=$out/core.wasm node --test --test-name-pattern="$NO_TRAP" web/host/tests/host.test.mjs web/host/tests/memory.test.mjs
stage "the host on the module of the checks" env CORE_WASM=$out/core-check.wasm node --test "web/host/tests/*.test.mjs"
stage "the server on the stand-in" env CORE_WASM= node --test "server/tests/*.test.mjs"
stage "build the module of reel" build reel.core.root "$out/reel.wasm"
stage "a project of a browser as a file" env CORE_WASM=$out/core-check.wasm node --test web/alone/tests/bundle.test.mjs
stage "the server on the module of the checks" env CORE_WASM=$out/core-check.wasm REEL_WASM=$out/reel.wasm SHIP_WASM=$out/core.wasm CHECK_OUT=$out node --test "server/tests/*.test.mjs"
stage "the samples of the contracts" env CORE_WASM=$out/core.wasm REEL_WASM=$out/reel.wasm node contracts/check.mjs "$out/contracts"
stage "a crash file plays in the VM" crash_in_vm
stage "the tests of core, project and the feature packages" blood test core project feature $FEATURES
echo
echo "=== $failed stage(s) failed"
[ "$failed" -eq 0 ]
