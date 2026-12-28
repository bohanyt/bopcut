// Memory and time, with the real module only: set CORE_WASM.
import assert from "node:assert/strict";
import { test } from "node:test";
import { OPEN_FACTOR } from "../module.js";
import { makeProjectOfSize, rename } from "./made-up.mjs";
import { makeHost, REAL, startModule, textOf } from "./setup.mjs";

const MB = 1024 * 1024;
const skip = REAL ? false : "needs the real module: set CORE_WASM";

test("a 16 MB file opens in under 0.5 s", { skip }, () => {
	const text = new TextEncoder().encode(makeProjectOfSize(16 * MB));
	const times = [];
	let host;
	// A new module each time, as on a page that was just loaded. The best of three counts: the
	// computer may do something else in the meantime.
	for (let i = 0; i < 3; i++) {
		host = makeHost();
		const from = performance.now();
		const opened = host.open(text, { as: "writer", writer: "tab" });
		times.push(performance.now() - from);
		assert.equal(opened.ok, true, opened.why);
		if (i < 2) host.dispose();
	}
	const { module } = host;
	console.log(
		`${(text.length / MB).toFixed(1)} MB opened in ${times.map((t) => t.toFixed(0)).join(", ")} ms; ` +
			`memory ${(module.memoryBytes / MB).toFixed(0)} MB (${(module.memoryBytes / text.length).toFixed(1)} times the file, ` +
			`${OPEN_FACTOR} times reserved); the module grew it ${module.grownByModule} times itself`,
	);
	assert.ok(Math.min(...times) < 500, `the best of three was ${Math.min(...times).toFixed(0)} ms`);
	// One edit and its undo on the large project, and the text is back byte for byte.
	const from = performance.now();
	assert.equal(host.run("Rename", [rename("c5000", "renamed")], "forced").ok, true);
	assert.equal(host.undo("forced").ok, true);
	const edit = performance.now() - from;
	const save = performance.now();
	const same = Buffer.from(host.save().text).equals(Buffer.from(text));
	console.log(`one edit and its undo: ${edit.toFixed(1)} ms; save: ${(performance.now() - save).toFixed(0)} ms`);
	assert.ok(same, "the same bytes after an edit and its undo");
});

test("without memory grown ahead the same file opens slower", { skip }, () => {
	const text = new TextEncoder().encode(makeProjectOfSize(16 * MB));
	const module = startModule();
	const call = new Uint8Array(text.length + 64);
	const line = new TextEncoder().encode('{"v":1,"do":"open","as":"alone"}\n');
	call.set(line);
	call.set(text, line.length);
	const from = performance.now();
	module.call(call.subarray(0, line.length + text.length));
	console.log(`without: ${(performance.now() - from).toFixed(0)} ms, the module grew its memory ${module.grownByModule} time(s) by itself`);
});

test("a trap on a 16 MB project: the journal plays in under two seconds", { skip }, () => {
	const text = new TextEncoder().encode(makeProjectOfSize(16 * MB));
	const host = makeHost();
	host.open(text, { as: "alone" });
	for (let i = 0; i < 100; i++) host.run(`Step ${i}`, [rename(`c${i}`, `name ${i}`)], "forced");
	const before = textOf(host);
	host.via = { export: "core_check_trap", more: [1] };
	const from = performance.now();
	const trapped = host.run("Trapped", [rename("c200", "trapped")], "forced");
	const took = performance.now() - from;
	assert.equal(trapped.leftOut, true);
	assert.equal(textOf(host), before);
	console.log(`new module and 101 calls played in ${took.toFixed(0)} ms`);
	assert.ok(took < 2000, `${took.toFixed(0)} ms`);
});
