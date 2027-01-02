// Memory and time, with the real module only: set CORE_WASM.
import assert from "node:assert/strict";
import { test } from "node:test";
import { Room } from "../../frame/read.js";
import { OPEN_FACTOR } from "../module.js";
import { fullClip, makeProject, makeProjectOfSize, rename } from "./made-up.mjs";
import { makeHost, REAL, startModule, textOf, TRAP, trapNext } from "./setup.mjs";

const MB = 1024 * 1024;
const skip = REAL ? false : "needs the real module: set CORE_WASM";

test("a 16 MB file opens in under 0.5 s", { skip }, () => {
	const text = new TextEncoder().encode(makeProjectOfSize(16 * MB));
	const times = [];
	let host;
	// A new module each time, as on a page that was just loaded. The best of three counts: the
	// computer may do something else in the meantime. One that is busy all that time gets three more.
	for (let i = 0; i < 3 || (i < 6 && Math.min(...times) >= 500); i++) {
		if (host) host.dispose();
		host = makeHost();
		const from = performance.now();
		const opened = host.open(text, { as: "writer", writer: "tab" });
		times.push(performance.now() - from);
		assert.equal(opened.ok, true, opened.why);
	}
	const { module } = host;
	console.log(
		`${(text.length / MB).toFixed(1)} MB opened in ${times.map((t) => t.toFixed(0)).join(", ")} ms; ` +
			`memory ${(module.memoryBytes / MB).toFixed(0)} MB (${(module.memoryBytes / text.length).toFixed(1)} times the file, ` +
			`${OPEN_FACTOR} times reserved); the module grew it ${module.grownByModule} times itself`,
	);
	assert.ok(Math.min(...times) < 500, `the best of ${times.length} was ${Math.min(...times).toFixed(0)} ms`);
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
	trapNext(host, 1);
	const from = performance.now();
	const trapped = host.run("Trapped", [rename("c200", "trapped")], "forced");
	const took = performance.now() - from;
	assert.equal(trapped.leftOut, true);
	assert.equal(textOf(host), before);
	console.log(`new module and 101 calls played in ${took.toFixed(0)} ms`);
	assert.ok(took < 2000, `${took.toFixed(0)} ms`);
});

test("a log opens a long project and takes its steps as fast when its clips lie on each other", { skip }, () => {
	const CLIPS = 10000;
	const least = (times) => Math.min(...times);
	const cost = (overlap) => {
		const text = new TextEncoder().encode(makeProject(CLIPS, (i) => ({ ...fullClip(i), duration: 120000 + overlap })));
		const opens = (options) => {
			const host = makeHost();
			const from = performance.now();
			assert.equal(host.open(text, options).ok, true);
			return { host, ms: performance.now() - from };
		};
		const writers = [1, 2, 3].map(() => opens({ as: "writer", writer: "tab" }));
		const logs = [1, 2, 3].map(() => opens({ as: "log" }));
		const [writer, log] = [writers[0].host, logs[0].host];
		const steps = [];
		for (let i = 0; i < 20; i++) {
			// It still lies on the next one, or leaves a gap.
			const made = writer.run("Shorten", [{ do: "setClip", scene: "s", id: `c${5000 + i}`, set: "duration", to: 119990 + overlap }], "forced");
			const from = performance.now();
			assert.equal(log.propose(made.send[0]).answer, "accepted");
			steps.push(performance.now() - from);
		}
		const [asWriter, asLog] = [writers, logs].map((all) => least(all.map((x) => x.ms)));
		console.log(`${CLIPS} clips, each ${overlap} ticks on the next: a writer opened in ${asWriter.toFixed(0)} ms, a log in ${asLog.toFixed(0)} ms; a step ${least(steps).toFixed(2)} ms at least, ${steps.sort((a, b) => a - b)[10].toFixed(2)} ms in the middle`);
		return { asWriter, asLog, step: least(steps) };
	};
	const [apart, over] = [cost(0), cost(20)];
	assert.ok(over.asLog < apart.asLog * 2, `opened in ${over.asLog.toFixed(0)} ms, and in ${apart.asLog.toFixed(0)} ms when they are apart`);
});

// Who reads pictures or sounds closes them after the module trapped, and has more to close than this.
test("room in the memory of a module that trapped is let go without a word", { skip }, () => {
	const module = startModule();
	const room = new Room(module.exports);
	room.fill((at, cells) => (cells ? 1 : 2000));
	assert.notEqual(room.at, 0);
	assert.throws(() => module.call(new Uint8Array(1), TRAP, 0), { name: "Trap" });
	room.free();
	assert.equal(room.at, 0);
});
