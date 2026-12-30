// Which version of the editor starts, is offered and may go (app/choose.js).
import assert from "node:assert/strict";
import { test } from "node:test";
import { cameUp, changedTo, choose, fellBack, isId, isWanted, mayGo, readCurrent, waiting } from "../../app/choose.js";

const id = (number) => `${number}-${"abcdef012345"}`;
const [A, B, C, D] = [7, 8, 9, 10].map(id);
const at = (now, before = null, more = {}) => ({ now, before, good: true, ...more });

test("only one kind of name is a version", () => {
	for (const name of [A, id(0), id(123456789)]) assert.ok(isId(name), name);
	for (const name of ["", ".", "..", "7", "07-abcdef012345", "7-abcdef01234", "7-ABCDEF012345", "7-abcdef012345 ", "7-abcdef012345\n", "../7-abcdef012345", "7-abcdef012345/x", ".new-7-abcdef012345", "projects", null, 7]) assert.equal(isId(name), false, String(name));
});

test("what current.json says, and what it can't say", () => {
	assert.deepEqual(readCurrent(JSON.stringify(at(B, A))), at(B, A));
	for (const text of ["", "{", "null", "[]", '"8"', "{}", '{"now":"../x"}', JSON.stringify({ now: null, before: A })]) assert.equal(readCurrent(text), null, text);
	assert.deepEqual(readCurrent(JSON.stringify({ now: B, before: "../../x", good: 1, failed: { [C]: 2, x: 1, [D]: "2" }, left: "9" })), at(B, null, { failed: { [C]: 2 } }));
	assert.equal(readCurrent(JSON.stringify({ now: B, before: B })).before, null);
});

test("the named version starts, or else the one before, or else the newest", () => {
	assert.deepEqual(choose(at(B, A), [A, B, C]), { id: B, watch: false, current: at(B, A) });
	assert.deepEqual(choose(at(B, A), [A, C]), { id: A, watch: false, current: at(A) });
	assert.deepEqual(choose(at(B, A), [C, D, id(3)]), { id: D, watch: false, current: at(D) });
	assert.deepEqual(choose(null, [id(9), id(10)]), { id: id(10), watch: false, current: at(id(10)) });
	assert.equal(choose(at(B, A), []), null);
	assert.equal(choose(null, []), null);
	// A version is watched only while there is one to go back to.
	assert.deepEqual(choose(at(B, A, { good: false }), [A, B]), { id: B, watch: true, current: at(B, A, { good: false }) });
	assert.deepEqual(choose(at(B, A, { good: false }), [B]), { id: B, watch: false, current: at(B) });
	assert.deepEqual(choose(at(B, A, { good: false, stopping: true }), [A, B]).current, at(B, A, { good: false }));
});

test("a newer version is taken, comes up, and is the one before for the next", () => {
	const taken = changedTo(at(A, id(3)), B);
	assert.deepEqual(taken, at(B, A, { good: false, older: id(3) }));
	assert.deepEqual(readCurrent(JSON.stringify(taken)), taken);
	assert.deepEqual(cameUp(taken), at(B, A));
	assert.equal(waiting(at(A), [A, B, D, C]), D);
	assert.equal(waiting(at(D), [A, B, C, D]), null);
});

test("a version that did not come up is offered once more, and then not", () => {
	const once = fellBack(changedTo(at(A), B));
	assert.deepEqual(once, at(A, null, { failed: { [B]: 1 } }));
	assert.ok(isWanted(B, once));
	const twice = fellBack(changedTo(once, B));
	assert.deepEqual(twice, at(A, null, { failed: { [B]: 2 } }));
	assert.deepEqual(readCurrent(JSON.stringify(twice)), twice);
	assert.equal(isWanted(B, twice), false);
	assert.ok(isWanted(C, twice));
	assert.equal(waiting(twice, [A, B]), null);
	assert.deepEqual(cameUp(changedTo(twice, C)), at(C, A));
	// The way back to the version before is still there.
	assert.deepEqual(fellBack(changedTo(at(B, A), C)), at(B, A, { failed: { [C]: 1 } }));
	assert.deepEqual(cameUp(changedTo(at(B, A), C)), at(C, B));
	// The second time it came up.
	assert.deepEqual(cameUp(changedTo(once, B)), at(B, A));
});

test("who went back is not offered what they left, only what comes after it", () => {
	const back = cameUp(changedTo(at(C, A), A));
	assert.deepEqual(back, at(A, C, { left: 9 }));
	assert.deepEqual([B, C, D].map((one) => isWanted(one, back)), [false, false, true]);
	// The way back is open in both directions.
	assert.deepEqual(changedTo(back, C), at(C, A, { good: false }));
	// The older one does not come up: the newer one is there again.
	assert.deepEqual(fellBack(changedTo(at(C, A), A)), at(C));
});

test("what may go: neither this one, the one before, the one that waits nor one that runs", () => {
	const all = [id(1), id(2), A, B, C];
	assert.deepEqual(mayGo(at(B, A), all), [id(1), id(2)]);
	assert.deepEqual(mayGo(at(B, A), all, { offers: false }), [id(1), id(2), C]);
	assert.deepEqual(mayGo(at(B, A), all, { running: [id(1)] }), [id(2)]);
	assert.deepEqual(mayGo(at(A, C, { left: 9 }), all), [id(1), id(2), B]);
	assert.deepEqual(mayGo(at(B, A, { good: false }), all), []);
	assert.deepEqual(mayGo(null, all), []);
	assert.deepEqual(mayGo(at(D), all), []);
});
