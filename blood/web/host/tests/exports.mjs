// Checks the two modules:  node web/host/tests/exports.mjs core.wasm core-check.wasm
// The one that ships has every function the host calls, nothing of the checks, and needs nothing
// from its host. The one of the checks has its own names for the same calls, and the two that
// trap or pass bytes on purpose.
import { readFileSync } from "node:fs";
import { gzipSync } from "node:zlib";

const BOTH = ["memory", "blood_alloc", "blood_free"];
const NEEDS = [...BOTH, "core_format", "core_open", "core_close", "core_call", "core_answer"];
const CHECKS = [...BOTH, "check_format", "check_open", "check_close", "check_call", "check_answer", "check_trap", "check_bytes"];
const [shipped, check] = process.argv.slice(2);
let failed = false;
const fail = (why) => {
	console.log(`FAIL ${why}`);
	failed = true;
};

function look(file, needs, never) {
	const bytes = readFileSync(file);
	const module = new WebAssembly.Module(bytes);
	const has = WebAssembly.Module.exports(module).map((e) => e.name);
	const imports = WebAssembly.Module.imports(module).map((e) => `${e.module}.${e.name}`);
	console.log(`${file}: ${bytes.length} bytes, ${gzipSync(bytes, { level: 9 }).length} compressed; exports ${has.join(" ")}`);
	for (const name of needs) if (!has.includes(name)) fail(`${file} has no ${name}`);
	for (const name of has) if (never.test(name)) fail(`${file} has ${name}, which is for checks only`);
	if (imports.length) fail(`${file} asks its host for ${imports.join(", ")}`);
	if (!has.includes("__blood_last_trap_ptr")) console.log(`note: ${file} has no __blood_last_trap_ptr: a trap comes without its record`);
	const instance = new WebAssembly.Instance(module, {});
	instance.exports.__wasm_call_ctors?.();
	const format = (instance.exports.core_format ?? instance.exports.check_format)?.();
	if (format !== 1) fail(`${file} speaks format ${format}, this host speaks 1`);
	console.log(`  an empty module takes ${(instance.exports.memory.buffer.byteLength / 1048576).toFixed(1)} MB`);
}

look(shipped, NEEDS, /check/);
look(check, CHECKS, /^$/);
process.exit(failed ? 1 : 0);
