// What a page keeps of steps that wait for the server (web/left.js): only those that really wait.
import assert from "node:assert/strict";
import { test } from "node:test";

const kept = new Map();
Object.defineProperty(globalThis, "localStorage", { configurable: true, value: { get length() { return kept.size; }, key: (n) => [...kept.keys()][n] ?? null, getItem: (name) => kept.get(name) ?? null, setItem: (name, value) => void kept.set(name, value), removeItem: (name) => void kept.delete(name) } });
const { leftBy, Waiting } = await import("../../web/left.js");

const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
const step = new TextEncoder().encode("{}");
function seatOf() {
	const pending = new Map();
	const seat = { writer: "tab-1", line: "a", read: 0, host: { pending, leave: () => ((seat.read += 1), { writer: "tab-1", seen: 0, next: 1, history: null, steps: [...pending.values()] }) } };
	return seat;
}

test("while somebody works and the server answers, nothing is read or written down; what gets no answer is, and goes when it has one", { timeout: 20000 }, async () => {
	const seat = seatOf();
	const waiting = new Waiting(seat, "p");
	// One step after the other, each answered when the next one is on its way: there is always one.
	let n = 0;
	for (const until = Date.now() + 2100; Date.now() < until; ) {
		seat.host.pending.set((n += 1), step);
		waiting.waits();
		seat.host.pending.delete(n - 1);
		await sleep(20);
	}
	assert.equal(seat.read, 0);
	assert.equal(kept.size, 0);
	// Within a second, also when others were answered just before.
	await sleep(1000);
	assert.equal(JSON.parse(kept.get("editor.left.p.tab-1")).steps.length, 1);
	seat.host.pending.clear();
	await sleep(1000);
	assert.equal(kept.size, 0);
	waiting.end();
});

test("what a page kept counts as it is once that page is gone: the server may have answered it while the next one waited", async () => {
	const name = "editor.left.p.tab-2";
	const keeps = (...steps) => kept.set(name, JSON.stringify({ v: 1, writer: "tab-2", steps }));
	keeps("one", "two");
	assert.deepEqual((await leftBy("p", async () => (keeps("two"), true))).steps, ["two"]);
	assert.equal(await leftBy("p", async () => false), null);
	assert.equal(await leftBy("p", async () => kept.delete(name)), null);
});
