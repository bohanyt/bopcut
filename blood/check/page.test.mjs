// Small parts of the page that need no browser. Run: node --test check/page.test.mjs
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { test } from "node:test";
import { goes, marksOf, nearest, rowAt, spotOf, wordAt } from "../web/caret.js";
import { rowsOf } from "../web/sources/rows-of.js";
import { boxesOf, cursorOf, held, inBox, isIn, pulled, turned } from "../web/box.js";
import { ChangeList } from "../web/change-list.js";
import { partsBetween } from "../web/changes.js";
import { cornersOf, pathOf, withCorner, written } from "../web/corner-path.js";
import { chooseInWindow, overInWindow } from "../web/in-window.js";
import { openDropped } from "../web/dropped-folders.js";
import { folded } from "../web/look-first.js";
import { inStyle } from "../web/names.js";
import { slid, stepAt } from "../web/scale.js";
import { Spares } from "../web/sources/quality.js";
import { openTarget } from "../web/sources/target.js";
import { endOfLine, scriptLines, withCodes } from "../web/script-lines.js";
import { TOPS, Tops } from "../web/tops.js";

test("lines of a script that are only written down get codes, and keep them", () => {
	const first = withCodes("One.\n\n2) Two.\n# a note\nThree.");
	assert.equal(first, "A01. One.\n\nA02. Two.\n# a note\nA03. Three.");
	// The same words again without codes, one of them changed, or one more.
	assert.equal(withCodes("One.\nToo.\nThree.", first), "A01. One.\nA02. Too.\nA03. Three.");
	assert.equal(withCodes("One.\nNew.\nTwo.\nThree.", first), "A01. One.\nA01b. New.\nA02. Two.\nA03. Three.");
	assert.equal(withCodes("Before.\nA01. One.\nA02. Two.\nMore.\nAnd more.", "A01. One.\nA02. Two."), "A03. Before.\nA01. One.\nA02. Two.\nA02b. More.\nA02c. And more.");
	// The same lines once more without codes, as they are in the file somebody has: with a letter, twice the same words, one
	// with other words and one more, and two that changed places.
	const four = "A01. One.\nA02. Two.\nA03. Three.\nA03b. One more.\nA04. Four.";
	assert.equal(withCodes("One.\nTwo.\nThree.\nOne more.\nFour.", four), four);
	assert.equal(withCodes("Yes.\nNo.\nYes.", "A01. Yes.\nA02. No.\nA03. Yes."), "A01. Yes.\nA02. No.\nA03. Yes.");
	assert.equal(withCodes("One.\nTwo.\nTree.\nOne more.\nFour.\nFive.", four), "A01. One.\nA02. Two.\nA03. Tree.\nA03b. One more.\nA04. Four.\nA04b. Five.");
	assert.equal(withCodes("Zero.\nOne.\nToo.\nThree.", "A01. One.\nA02. Two.\nA03. Three."), "A04. Zero.\nA01. One.\nA02. Too.\nA03. Three.");
	assert.equal(withCodes("Two.\nOne.\nThree.", "A01. One.\nA02. Two.\nA03. Three."), "A02. Two.\nA01. One.\nA03. Three.");
	// Another script of as many lines has none of the old ones.
	assert.equal(withCodes("Red.\nGreen.\nBlue.", "A01. One.\nA02. Two.\nA03. Three.", ["A01"]), "B01. Red.\nB02. Green.\nB03. Blue.");
	// Nor the others of one that only begins the same way, but for a line that is still nearly the same.
	assert.equal(withCodes("Hello.\nRed.\nGreen is fine.\nBlue.\nThe end of it.", "A01. Hello.\nA02. One.\nA03. Two.\nA04. Three.\nA05. That is the end of it."), "A01. Hello.\nA01b. Red.\nA01c. Green is fine.\nA01d. Blue.\nA05. The end of it.");
	// A take of a line that is gone has its code still.
	assert.equal(withCodes("A01. One.\nNew.", "A01. One.", ["A01B"]), "A01. One.\nA01c. New.");
	assert.equal(withCodes("Another script.", "", ["A01", "B02"]), "C01. Another script.");
	for (const same of ["Notes\nA01. One.\nmore notes", "A01. One.\nA02. Two.", ""]) assert.equal(withCodes(same), same);
	assert.equal(withCodes("Notes\nA01. One.\nmore", "Notes\nA01. One."), "Notes\nA01. One.\nmore");
	const long = scriptLines(withCodes(Array.from({ length: 100 }, (_, i) => `Line ${i}`).join("\n")));
	assert.equal(`${long[0].code} ${long[99].code}`, "A001 A100");
});

test("the place where a line of a script ends, for the one who corrects it", () => {
	const upTo = (text, i) => text.slice(0, endOfLine(text, i));
	const coded = "Notes\n\nA01. One.\nmore notes\r\nA02. Two.  \r\n\nA03. Three.";
	assert.deepEqual([0, 1, 2].map((i) => upTo(coded, i).split("\n").at(-1)), ["A01. One.", "A02. Two.", "A03. Three."]);
	assert.equal(upTo("One.\n\n  Two.\nThree.", 1), "One.\n\n  Two.");
	assert.equal(upTo("One.", 7), "One.");
});

test("the settings have the names of the style, and keep their keys", () => {
	const parts = [{ kind: "number", key: "opacity", label: "How solid" }, { kind: "text", key: "scale", label: "Size" }, { kind: "number", key: "speed", label: "Speed" }];
	const labels = (style, lang) => inStyle(style, lang, "place", parts).map(({ key, label }) => `${key} ${label}`).join();
	assert.equal(labels("capcut", "en"), "opacity Opacity,scale Size,speed Speed");
	assert.equal(labels("capcut", "id"), "opacity Opasitas,scale Size,speed Speed");
	assert.equal(labels("bopcut", "en"), "opacity How solid,scale Size,speed Speed");
	// One piece of a key can be anything, and a list has names for its items.
	const [soft, cut] = inStyle("premiere-pro", "id", "looks", [
		{ kind: "number", key: "masks.a1.feather", label: "Soft edge" },
		{ kind: "choice", key: "cut", label: "Transition", items: [{ key: "crossfade", label: "Crossfade" }, { key: "wipe", label: "Wipe" }] },
	]);
	assert.equal([soft.label, cut.label, ...cut.items.map(({ label }) => label)].join(), "Mask Feather,Transition,Cross Dissolve,Wipe");
});

test("the tops of a sound are the same however it is cut into pieces", () => {
	const rate = 44_100;
	const sound = Float32Array.from({ length: rate }, (_, i) => (i < rate / 2 ? 0.25 : -0.75) * (i % 7 === 0 ? 1 : 0.1));
	const heard = (size) => {
		const tops = new Tops();
		const out = [];
		for (let i = 0; i < sound.length; i += size) {
			tops.add([sound.subarray(i, i + size)], i / rate, rate);
			out.push(...tops.take());
		}
		return [...out, ...tops.take(true)];
	};
	const all = heard(rate);
	assert.equal(all.length, TOPS);
	assert.deepEqual([all[0], all[TOPS / 2 - 1], all[TOPS / 2], all.at(-1)], [64, 64, 191, 191]);
	for (const size of [100, 220, 1024, 4801]) assert.deepEqual(heard(size), all, `pieces of ${size}`);
	// A sound that begins late is silent before, and the louder channel counts.
	const late = new Tops();
	late.add([new Float32Array(441).fill(0.1), new Float32Array(441).fill(0.5)], 0.02, rate);
	assert.deepEqual([...late.take(true)], [0, 0, 0, 0, 128, 128]);
	// A beep of 0.07 s is as loud as it is, and not lost in the silence around it.
	const beep = new Tops();
	beep.add([Float32Array.from({ length: rate }, (_, i) => (i >= rate / 2 && i < 0.57 * rate ? 0.3 * Math.sin((2 * Math.PI * 880 * i) / rate) : 0))], 0, rate);
	const around = [...beep.take(true)];
	assert.deepEqual([around[TOPS * 0.45], around[TOPS * 0.6]], [0, 0]);
	assert.ok(Math.abs(around[TOPS * 0.53] - 0.3 * 255) <= 1, `${around[TOPS * 0.53]}`);
});

test("the turn handle stays in view", () => {
	const preview = [960, 558];
	assert.deepEqual(held([480, 30], preview), [480, 30]);
	// A clip over the whole height: 10 points under the top, for a finger 16.
	assert.deepEqual(held([480, 9 - 24], preview), [480, 10]);
	assert.deepEqual(held([480, -15], preview, true), [480, 16]);
	assert.deepEqual(held([480, -48], preview), [480, 10]);
	assert.deepEqual(held([480, -49], preview), [480, -49]);
	assert.deepEqual(held([-20, 300], preview), [10, 300]);
});

test("the box of a clip that is turned, and of one that is cut off too", () => {
	const frame = [1920, 1080];
	/** As `place` says it: the part of the picture that shows, turned, and the box around it. */
	const said = ({ x, y, turn, width, height }, shows = [width, height]) => {
		const corners = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([right, down]) => turned([(right * shows[0]) / 2, (down * shows[1]) / 2], turn));
		const [xs, ys] = [corners.map(([dx]) => x + dx), corners.map(([, dy]) => y + dy)];
		const box = [Math.min(...xs) / 1920 + 0.5, Math.min(...ys) / 1080 + 0.5, (Math.max(...xs) - Math.min(...xs)) / 1920, (Math.max(...ys) - Math.min(...ys)) / 1080];
		return JSON.stringify({ v: 1, ok: true, got: { placed: [{ clip: "a", turn, width, height, box }] } });
	};
	for (const [turn, shows] of [[0, [400, 300]], [30, [400, 300]], [30, [250, 300]], [-100, [400, 120]], [45, [400, 300]]]) {
		const [box] = boxesOf(said({ x: 100, y: -50, turn, width: 400, height: 300 }, shows), frame);
		const now = [box.x, box.y, box.width, box.height].map(Math.round);
		assert.deepEqual(now, [100, -50, ...shows], `turned by ${turn}`);
	}
	assert.deepEqual(boxesOf("", frame), []);
	// A clip of which nobody knows the size.
	assert.deepEqual(boxesOf('{"got":{"placed":[{"clip":"a","x":0,"y":0,"turn":0}]}}', frame), []);
});

test("a place in a turned box, and the pointer over its handles", () => {
	const box = { x: 0, y: 0, width: 200, height: 20, turn: 90 };
	assert.equal(isIn([0, 90], box), true);
	assert.equal(isIn([90, 0], box), false);
	assert.deepEqual([[1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0], [-1, -1]].map(([right, down]) => cursorOf(right, down, 0)), ["ew-resize", "nwse-resize", "ns-resize", "nesw-resize", "ew-resize", "nwse-resize"]);
	assert.equal(cursorOf(1, 0, 90), "ns-resize");
	assert.equal(cursorOf(1, 0, -90), "ns-resize");
});

test("a box in a picture is moved and pulled, also turned and outside of it", () => {
	const near = (now, wanted) => now.forEach((value, i) => assert.ok(Math.abs(value - wanted[i]) < 1e-9, `${now} for ${wanted}`));
	near(pulled([0.6, 0.1, 0.2, 0.3], null, [-0.2, 0.2]), [0.4, 0.3, 0.2, 0.3]);
	near(pulled([0.6, 0.1, 0.2, 0.3], null, [0.5, 0]), [0.8, 0.1, 0.2, 0.3]);
	near(pulled([0.6, 0.1, 0.2, 0.3], null, [0.5, 0], { loose: true }), [1.1, 0.1, 0.2, 0.3]);
	near(pulled([0.2, 0.2, 0.4, 0.4], [-1, 0], [0.9, 0]), [0.59, 0.2, 0.01, 0.4]);
	// Turned upright in a wide picture: its right side points down, and the side across stays where it is.
	const how = { size: [1600, 900], turn: 90 };
	const was = [0.4, 0.4, 0.2, 0.2];
	const now = pulled(was, [1, 0], [0, 0.1], how);
	near([now[2] * 1600], [0.2 * 1600 + 0.1 * 900]);
	near(inBox(now, [-1, 0], how), inBox(was, [-1, 0], how));
	near(inBox(now, [1, 0], how), [0.5, inBox(was, [1, 0], how)[1] + 0.1]);
});

test("three findings of a kind are one row, at the first", () => {
	const list = [{ kind: "gap", from: 4 }, { kind: "flash", from: 2 }, { kind: "gap", from: 6 }, { kind: "gap", from: 9 }, { kind: "nobody knows", from: 1 }, { kind: "flash", from: 5 }];
	assert.deepEqual(folded(list), [{ kind: "flash", from: 2, count: 1 }, { kind: "gap", from: 4, count: 3 }, { kind: "flash", from: 5, count: 1 }]);
	// Of files that are missing each has its name.
	const gone = ["a.mp4", "b.mp4", "c.mp4"].map((name, from) => ({ kind: "offline", from, name }));
	assert.deepEqual(folded(gone), gone.map((one) => ({ ...one, count: 1 })));
	assert.deepEqual(folded([{ kind: "font", from: 1, name: "Lost Pen" }]), [{ kind: "font", from: 1, count: 1, name: "Lost Pen" }]);
});

test("the corners of a mask: where they are in the picture, and one more on a curve", () => {
	const side = "-0.1 -0.1 0 0 0 0;0.1 -0.1 0 0 0.1 0;0.1 0.1 0 0 0 0";
	assert.equal(written(cornersOf(side, {})), side);
	// A quarter turn in a picture twice as wide as high.
	const [first] = cornersOf("0.1 0 0 0 0.1 0;0 0 0 0 0 0;0 0.1 0 0 0 0", { x: 0.2, y: 0.1, turn: 90, scale: 2, size: [200, 100] });
	assert.deepEqual(first.map((cell) => Number(cell.toFixed(6)) + 0), [0.2, 0.5, 0, 0, 0, 0.4]);
	const corners = cornersOf(side, {});
	const on = (x, y) => [x * 1000, y * 1000];
	assert.equal(pathOf(corners, on), "M-100.0 -100.0C-100.0 -100.0 100.0 -100.0 100.0 -100.0C200.0 -100.0 100.0 100.0 100.0 100.0C100.0 100.0 -100.0 -100.0 -100.0 -100.0Z");
	const more = withCorner(corners, [0.14, 0], [100, 100]);
	assert.equal(more.at, 2);
	assert.equal(more.corners.length, 4);
	// The curve is the same: its middle was the corner that came.
	assert.deepEqual(more.corners[2].slice(0, 2).map((cell) => Number(cell.toFixed(4))), [0.1375, 0]);
	assert.deepEqual(more.corners[1].slice(4).map((cell) => Number(cell.toFixed(4))), [0.05, 0]);
	// On a straight line it is sharp.
	const sharp = withCorner(corners, [0, 0.02], [100, 100]);
	assert.deepEqual([sharp.at, ...sharp.corners[3].slice(2)], [3, 0, 0, 0, 0]);
});

test("the parts of the film that are different from an earlier version", () => {
	const S = 120000;
	const clip = (id, start, length, more = {}) => ({ id, type: "video", startTime: start * S, duration: length * S, params: {}, ...more });
	const film = (...scenes) => ({ scenes: scenes.map(([id, ...elements]) => ({ id, tracks: { overlay: [], main: { id: "main", elements }, audio: [] } })) });
	const was = film(["s", clip("a", 0, 2), clip("b", 2, 2), clip("c", 4, 2), clip("d", 20, 2)], ["in", clip("x", 0, 5)]);
	assert.equal(partsBetween(was, was, "s"), null);
	// Who changed a clip last is no change of it.
	assert.equal(partsBetween(was, film(["s", clip("a", 0, 2, { agentId: "w" }), clip("b", 2, 2), clip("c", 4, 2), clip("d", 20, 2)], ["in", clip("x", 0, 5)]), "s"), null);
	// One that is shorter, one that is new, and one that only moved up.
	assert.deepEqual(partsBetween(was, film(["s", clip("a", 0, 1), clip("b", 1, 2), clip("c", 3, 2), clip("e", 10, 1), clip("d", 20, 2)], ["in", clip("x", 0, 5)]), "s"), { scene: "s", parts: [[0, S], [10 * S, 11 * S]] });
	assert.deepEqual(partsBetween(was, film(["s", clip("a", 0, 2), clip("b", 2, 2), clip("c", 4, 2), clip("d", 9, 2)], ["in", clip("x", 0, 5)]), "s"), { scene: "s", parts: [[9 * S, 11 * S]] });
	// One that is gone, close to one that is changed: they play as one part.
	assert.deepEqual(partsBetween(was, film(["s", clip("a", 0, 2, { muted: true }), clip("c", 4, 2), clip("d", 20, 2)], ["in", clip("x", 0, 5)]), "s"), { scene: "s", parts: [[0, 2.5 * S]] });
	// The open scene comes first, and another one when nothing is different there.
	const inside = film(["s", clip("a", 0, 1), clip("b", 2, 2), clip("c", 4, 2), clip("d", 20, 2)], ["in", clip("x", 0, 4)]);
	assert.equal(partsBetween(was, inside, "in").scene, "in");
	assert.equal(partsBetween(was, film(["s", clip("a", 0, 2), clip("b", 2, 2), clip("c", 4, 2), clip("d", 20, 2)], ["in", clip("x", 0, 4)]), "s").scene, "in");
});

test("a slider that goes by factors has room for the small numbers, and its steps grow with the number", () => {
	const { place, value } = slid(true);
	const at = (share) => value(place(0.1) + share * (place(100) - place(0.1)));
	// The speed of a clip, from 0.1 to 100 times: 1 is a third of the way, 3.16 the middle.
	assert.deepEqual([0, 1 / 3, 0.5, 2 / 3, 1].map((share) => Number(at(share).toFixed(3))), [0.1, 1, 3.162, 10, 100]);
	assert.deepEqual([0.1, 0.95, 1, 9.95, 10, 55, 100].map((now) => stepAt(now, 0.05, true)), [0.05, 0.05, 0.05, 0.05, 0.5, 0.5, 5]);
	// Any other one is even.
	assert.deepEqual([slid(false).place("2.5"), slid(false).value("2.5"), stepAt(55, 0.05, false)], [2.5, 2.5, 0.05]);
});

test("no rule of the page looks through all of it for something", () => {
	// `body:has(…)` makes the browser work out the look of the whole page again at every change in it: 14 ms for each
	// picture of a long film that plays.
	const web = new URL("../web/", import.meta.url);
	for (const name of readdirSync(web).filter((one) => one.endsWith(".css")))
		for (const [rule] of readFileSync(new URL(name, web), "utf8").matchAll(/(?:^|[\s,}])(?:body|html|:root|\.phone|\.cards|\.fingers|\.tops):(?:not\()?(?:has|:has)\(.*/gm)) assert.fail(`${name}: ${rule.trim()}`);
});

test("a clip that an AI changed goes back to what the person had, and asks when they changed it since", () => {
	const project = { a: "one", b: "two" };
	const bytes = () => new TextEncoder().encode(JSON.stringify(project));
	// Like `review.changes`: every clip that is another one now.
	const changesOf = (text) => {
		const was = JSON.parse(new TextDecoder().decode(text));
		return Object.keys(project).filter((clip) => was[clip] !== project[clip]).map((clip) => ({ scene: "s", clip, how: "changed", fields: [{ name: "content" }], asked: "" }));
	};
	const step = (clip, set = "params") => ({ edits: [{ do: "setClip", scene: "s", id: clip, set }] });
	let list = new ChangeList();
	const says = () => list.rows(changesOf).map(({ clip, mine }) => `${clip}${mine ? " too" : ""}`).join();
	const before = (clip) => JSON.parse(new TextDecoder().decode(list.before({ scene: "s", clip })))[clip];
	const agent = (clip, text) => {
		list.agent(step(clip), bytes);
		project[clip] = text;
	};
	const person = (clip, text, set) => {
		project[clip] = text;
		list.person(step(clip, set));
	};

	agent("a", "AI");
	assert.equal(says(), "a");
	// What the person did to another clip before the AI came to it is no part of what goes.
	person("b", "mine");
	assert.equal(says(), "a");
	agent("b", "AI");
	assert.equal(says(), "a,b");
	assert.deepEqual([before("a"), before("b")], ["one", "mine"]);
	// A change of theirs after it: told. Pushed along by another clip, with no other start: not.
	person("a", "AI and mine");
	person("b", "AI", "start");
	assert.equal(says(), "a too,b");
	// Moved by hand it has a mark, and it is theirs; taken back, it is not.
	const marked_ = (to) => ({ edits: [{ do: "setClip", scene: "s", id: "b", set: "start", to: 1 }, { do: "setClip", scene: "s", id: "b", set: "humanFields", to }] });
	list.person(marked_(["start"]));
	assert.equal(says(), "a too,b too");
	list.person(marked_(null));
	assert.equal(says(), "a too,b");
	// It is all there in a page that loads again.
	list = ChangeList.read(list.written());
	assert.equal(says(), "a too,b");
	assert.equal(before("b"), "mine");
	// Undo of what the AI did is no change of theirs.
	list.person({ ...step("b"), undo: "agent-x#3-4" });
	assert.equal(says(), "a too,b");
	// The AI at a clip again that they changed: it goes back to what they made of it, and is no longer one that asks.
	const before_ = project.a;
	agent("a", "AI over mine");
	assert.equal(says().split(",").sort().join(), "a,b");
	assert.equal(before("a"), before_);
	// What goes because they took the AI's step back is none to answer either.
	const held = ChangeList.read(list.written());
	held.undone({ edits: [{ do: "removeClip", scene: "s", id: "a" }], undo: "agent-x#1" });
	assert.deepEqual(held.rows(changesOf).map(({ clip }) => clip), ["b"]);
	// Kept is kept, whatever the person does to it, until the AI changes it again.
	list.answered(["s\na"]);
	person("a", "only mine");
	assert.equal(says(), "b");
	agent("a", "AI again");
	assert.equal(says().split(",").sort().join(), "a,b");
	assert.equal(before("a"), "only mine");
	// Nothing different is nothing to answer.
	project.a = "only mine";
	list.answered(["s\nb"]);
	assert.equal(says(), "");
	assert.equal(list.size, 0);
	// A version from before: every clip that is another one since.
	list.since(new TextEncoder().encode(JSON.stringify({ a: "only mine", b: "old" })), changesOf);
	assert.equal(says(), "b");
	// What a person set since then is theirs, also where this page did not see them do it.
	const film = (marks, words) => new TextEncoder().encode(JSON.stringify({ scenes: [{ id: "s", tracks: { overlay: [], audio: [], main: { elements: [{ id: "c", words, humanFields: marks }, { id: "d", words, humanFields: ["start"] }] } } }] }));
	const marked = new ChangeList();
	marked.since(film([], "old"), () => ["c", "d"].map((clip) => ({ scene: "s", clip, how: "changed", fields: [], asked: "" })), film(["params.content"], "new"));
	assert.deepEqual(marked.rows(() => ["c", "d"].map((clip) => ({ scene: "s", clip, how: "changed", fields: [], asked: "" }))).map(({ clip, mine }) => [clip, mine]), [["c", true], ["d", false]]);
	assert.equal(ChangeList.read("no list").size, 0);
	assert.equal(ChangeList.read(null).size, 0);
	// The list of the version before this one is no less to answer.
	assert.equal(ChangeList.read(JSON.stringify({ v: 1, bases: [{ text: "{}", mine: [], since: false }], open: [["s\na", 0, ""]] })).size, 1);
});

test("what an AI changed before and while the person was away goes back to before both, without what they did elsewhere or inside", () => {
	const film = (words, marks = {}) => new TextEncoder().encode(JSON.stringify({ words, scenes: [{ id: "s", tracks: { overlay: [], audio: [], main: { elements: Object.keys(words).map((id) => ({ id, humanFields: marks[id] })) } } }] }));
	const row = (clip, more) => ({ scene: "s", clip, how: "changed", fields: [], asked: "", ...more });
	const change = (scene, id) => ({ edits: [{ do: "setClip", scene, id, set: "params" }] });
	const mine = (rows) => rows.map((one) => `${one.clip}${one.mine ? " too" : ""}`).join();
	let list = new ChangeList();
	list.agent(change("s", "a"), () => film({ a: "1", b: "1", c: "1" }));
	list.agent(change("s", "c"), () => film({ a: "2", b: "1", c: "1" }));
	// The page goes. The AI changes b meanwhile, and the person a, in another window.
	list = ChangeList.read(list.written());
	list.since(film({ a: "2", b: "1", c: "2" }), () => [row("b")], film({ a: "3", b: "2", c: "2" }, { a: ["params.content"] }));
	const rows = list.rows(() => [row("a"), row("b"), row("c")]);
	assert.equal(mine(rows).split(",").sort().join(), "a too,b,c");
	const [fields, text] = list.all(rows);
	assert.deepEqual(fields.keep, [{ scene: "s", clip: "a" }]);
	assert.deepEqual(fields.back.map(({ clip }) => clip).sort(), ["b", "c"]);
	assert.deepEqual(JSON.parse(text).from.words, { a: "1", b: "1", c: "1" }, "the project from before the first of them");
	// A compound clip that the AI made goes with all that is in it: it asks once the person was in there.
	list = new ChangeList();
	list.agent({ edits: [{ do: "insertScene", value: { id: "in", tracks: { main: { elements: [{ id: "x" }] } } } }, { do: "insertClip", scene: "s", value: { id: "c" } }] }, () => film({}));
	const made = () => [row("c", { how: "new", shows: "in" }), row("x", { how: "new", scene: "in" })];
	assert.equal(mine(list.rows(made)), "c,x");
	list.person(change("in", "x"));
	assert.equal(mine(list.rows(made)), "c too,x too");
});

// A text as sources/text.js lays it out, where every letter is 10 wide, and one that joins the next one 6.
const lettersOf = (text) => Array.from(new Intl.Segmenter(undefined, { granularity: "grapheme" }).segment(text), ({ segment }) => segment);
const widthOf = (text) => lettersOf(text.replace("\u200D", "")).reduce((sum, _, i, all) => sum + (i + 1 === all.length && !text.endsWith("\u200D") ? 10 : /[\u0600-\u06FF]/.test(all[i]) ? 6 : 10), 0);
const laidOut = (says, lines, more = {}) => {
	const made = { says, shift: 0, bump: 1, caseOf: (text) => text, lines: lines.map(({ words, ...line }, i) => ({ isRight: false, isMixed: false, up: 8, down: 2, base: 12 * i, left: 0, ...line, words: words.map(([raw, from, x]) => ({ text: raw, raw, from, x, width: widthOf(raw), scale: 1 })) })), ...more };
	return { rows: rowsOf(made, widthOf, lettersOf), space: 10 };
};

test("the caret stands between the letters of a text on the picture, and goes from line to line", () => {
	// A long line that broke by itself after "two".
	const text = laidOut("one two more\nend", [{ words: [["one", 0, -35], ["two", 4, 5]] }, { words: [["more", 8, -20]] }, { words: [["end", 13, -15]] }]);
	assert.deepEqual(spotOf(text, 0), { row: 0, x: -35 });
	assert.deepEqual(spotOf(text, 5), { row: 0, x: 15 });
	assert.deepEqual(spotOf(text, 7), { row: 0, x: 35 });
	assert.deepEqual(spotOf(text, 8), { row: 1, x: -20 });
	assert.deepEqual(spotOf(text, 16), { row: 2, x: 15 });
	assert.equal(rowAt(text, -50), 0);
	assert.equal(rowAt(text, 11), 1);
	assert.equal(rowAt(text, 99), 2);
	assert.deepEqual(nearest(text, 7, 0), { index: 4, letter: 4 });
	assert.deepEqual(nearest(text, 999, 1), { index: 12, letter: 11 });
	assert.deepEqual(marksOf(text, 5, 9), [{ row: 0, left: 15, right: 45 }, { row: 1, left: -20, right: -10 }]);
	// The place across is kept through a shorter line.
	const down = goes(text, "ArrowDown", 7);
	assert.deepEqual(down, { index: 12, goal: 35 });
	assert.deepEqual(goes(text, "ArrowUp", down.index, down.goal), { index: 7, goal: 35 });
	assert.equal(goes(text, "ArrowUp", 2).index, 0);
	assert.equal(goes(text, "ArrowDown", 14).index, 16);
	assert.equal(goes(text, "Home", 10).index, 8);
	assert.equal(goes(text, "End", 4).index, 7);
	assert.equal(goes(text, "ArrowLeft", 4), null);
});

test("an emoji is one letter, two spaces are two places, and an empty line has one", () => {
	const text = laidOut("a \u{1F44D}\u{1F3FD}b  c\n", [{ words: [["a", 0, 0], ["\u{1F44D}\u{1F3FD}b", 2, 20], ["", 8, 50], ["c", 9, 60]] }, { words: [["", 11, 0]] }]);
	assert.deepEqual(text.rows[0].pieces[2].map(([at]) => at), [2, 6, 7]);
	assert.deepEqual([7, 8, 9, 10].map((at) => spotOf(text, at).x), [40, 50, 60, 70]);
	assert.deepEqual(spotOf(text, 11), { row: 1, x: 0 });
	// A caption has no words on such a line.
	const caption = laidOut("a\n\nb", [{ words: [["a", 0, 0]] }, { words: [] }, { words: [["b", 3, 0]] }]);
	assert.deepEqual([1, 2, 3].map((at) => spotOf(caption, at).row), [0, 1, 2]);
});

test("the caret goes from right to left in Arabic, by the width of letters that join", () => {
	const text = laidOut("\u0645\u0631\u062D\u0628 \u0623", [{ isRight: true, words: [["\u0645\u0631\u062D\u0628", 0, 20], ["\u0623", 5, 0]] }]);
	assert.deepEqual([0, 1, 2, 4, 5, 6].map((at) => spotOf(text, at).x), [48, 42, 36, 20, 10, 0]);
	assert.deepEqual(marksOf(text, 0, 4), [{ row: 0, left: 20, right: 48 }]);
});

test("two presses take a word, in any script", () => {
	assert.deepEqual(wordAt("Look, there", 7), [6, 11]);
	assert.deepEqual(wordAt("Look, there", 4), [4, 5]);
	assert.deepEqual(wordAt("", 0), [0, 0]);
});

test("an export that is stopped takes its empty file along, and never the film another page wrote there meanwhile", async () => {
	for (const [before, meanwhile, left] of [[0, 0, null], [0, 500, 500], [70, 70, 70]]) {
		let size = before;
		const file = {
			getFile: async () => {
				if (size === null) throw Error("It is gone.");
				return { size };
			},
			createWritable: async () => ({ write: async () => {}, abort: async () => {} }),
			remove: async () => void (size = null),
		};
		const target = await openTarget({ file });
		await target.write(0, new Uint8Array(9));
		size = meanwhile;
		await target.giveUp(Error("stopped"));
		assert.equal(size, left, `${before} bytes before, ${meanwhile} at the end`);
	}
});

test("the window is told before its file is written to, and one that says nothing afterwards keeps no export waiting", async (t) => {
	const said = [];
	const host = new EventTarget();
	let whenOver = null;
	host.postMessage = (one) => {
		said.push(one.ask);
		const answer = one.ask === "save" ? { saves: one.id, chosen: true, key: 7 } : one.ask === "writes" ? { writes: one.key } : whenOver;
		if (answer) queueMicrotask(() => host.dispatchEvent(Object.assign(new Event("message"), { data: answer, additionalObjects: one.ask === "save" ? [file] : [] })));
		if (one.ask === "save") assert.equal(one.tells, true);
	};
	const file = { name: "film (2).wav", getFile: async () => ({ size: 0 }), createWritable: async () => (said.push("written"), { write: async () => {}, close: async () => {} }) };
	Object.assign(globalThis, { window: { chrome: { webview: host }, bopcutWindow: { saves: true, writes: true } }, document: { documentElement: { lang: "en" } } });
	t.after(() => {
		delete globalThis.window;
		delete globalThis.document;
	});
	const exported = async () => {
		assert.equal(await chooseInWindow({ name: "film", ending: "wav" }), file);
		await (await openTarget({ file })).close();
	};
	await exported();
	assert.deepEqual(said, ["save", "writes", "written"]);
	t.mock.timers.enable({ apis: ["setTimeout"] });
	const over = overInWindow(file, true);
	t.mock.timers.tick(60000);
	assert.deepEqual(await over, { file, name: "film (2).wav", stays: "" });
	// It is in its place, and the window could not make a handle of it.
	await exported();
	whenOver = { over: 7, stays: "", at: "film.wav" };
	assert.deepEqual(await overInWindow(file, true), { file, name: "film.wav", stays: "" });
});

test("a film that is too slow for the computer has the rest move seldom, until it was smooth for a good while", () => {
	const spares = new Spares();
	let now = 0;
	/** Pictures that come every `each` milliseconds for so many of them. Answers how long the film was behind. */
	const plays = (each, long) => {
		let behind = 0;
		for (const end = now + long; now < end; now += each) {
			spares.tick(now, 30);
			if (spares.isBehind) behind += each;
		}
		return behind;
	};
	spares.begin();
	assert.equal(plays(33, 5000), 0, "a smooth film");
	plays(100, 2000);
	assert.equal(spares.isBehind, true, "after two seconds with a third of the pictures");
	// Sparing the rest made it smooth: that alone is no reason to go back at once, or it would jump to and fro.
	assert.equal(plays(33, 5000) > 4900, true, "five smooth seconds later");
	plays(33, 6000);
	assert.equal(spares.isBehind, false, "after a good while");
	plays(100, 2000);
	assert.equal(plays(33, 12000) > 11900, true, "the second time it waits longer");
	// A page that was hidden is no slow computer.
	const other = new Spares();
	other.begin();
	for (const at of [0, 33, 66, 9000, 9033, 9066, 9100]) other.tick(at, 30);
	assert.equal(other.isBehind, false, "after the page was hidden");
});

test("a dropped folder gives what lies in it: all of a hundred files without a word, and a file that can't be read costs only itself", async () => {
	globalThis.document ??= { documentElement: { lang: "en" } };
	const file = (name, isBroken) => ({ name, isDirectory: false, file: (done, fail) => (isBroken ? fail(Error("gone")) : done({ name })) });
	const folder = (name, entries) => ({ name, isDirectory: true, createReader: () => ({ readEntries: (done) => done(entries.splice(0, 40)) }) });
	const dropped = (...all) => openDropped({ items: all.map((entry) => ({ kind: "file", webkitGetAsEntry: () => entry, getAsFile: () => ({ name: entry.name }) })) });
	const many = (n) => Array.from({ length: n }, (_, i) => file(`${i + 1}.mp4`));

	const all = await dropped(folder("Trip", many(100)));
	assert.deepEqual([all.files.length, all.files[1].name, all.why], [100, "2.mp4", ""]);
	const more = await dropped(folder("Trip", many(101)));
	assert.equal(more.files.length, 100);
	assert.match(more.why, /100.*Trip/);
	// Once there are too many the folders after them are not read.
	let isRead = false;
	const last = { ...folder("z", many(1)), createReader: () => ((isRead = true), { readEntries: (done) => done([]) }) };
	assert.equal((await dropped(folder("Disk", [folder("a", many(101)), last]))).files.length, 100);
	assert.equal(isRead, false);
	// What was dropped beside a large folder is not part of it, and comes too.
	const beside = await dropped(folder("Trip", many(101)), file("song.mp3"));
	assert.equal(beside.files.at(-1).name, "song.mp3");

	const some = await dropped(folder("Trip", [file("a.mp4"), file("b.mp4", true), file("notes.txt"), folder("more", [file("c.jpg")])]));
	assert.deepEqual(some.files.map(({ name }) => name), ["a.mp4", "c.jpg"]);
	assert.match(some.why, /b\.mp4/);
	assert.equal(dropped(file("a.mp4")), null);
});

test("no reason the server gives speaks of the person to the person", async () => {
	globalThis.document ??= { documentElement: { lang: "en" } };
	const { inWords } = await import("../web/refusals.js");
	// Those that say what to send are answers to an agent alone.
	const lines = [...readFileSync(new URL("../web/refusals.js", import.meta.url), "utf8").matchAll(/^\t("[^\n]*?(?<!\\)"): "/gm)].map(([, line]) => JSON.parse(line)).filter((line) => /\bthe person\b/i.test(line) && !line.includes('send "'));
	assert.ok(lines.length > 0);
	assert.deepEqual(lines.map(inWords).filter((line) => /\bthe person\b/i.test(line)), []);
});
