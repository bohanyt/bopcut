// "Undo all" in the list of what an AI changed (web/ai-changes.js): whatever the AI did, the film is what it was, with what
// the person did since.
//   CORE_WASM=path/to/core-check.wasm node --test blood/server/tests/undo-all.test.mjs
import assert from "node:assert/strict";
import { test } from "node:test";
import { FILES, project, scene, track } from "../../check/lib/project.mjs";
import { ChangeList, keyOfRow } from "../../web/change-list.js";
import { toText } from "../../web/host/message.js";
import { makeHost, REAL } from "./setup.mjs";

const TIME = { timeout: 120000, skip: REAL ? false : "needs the real module: set CORE_WASM" };
const SHOTS = ["v1", "v2", "v3", "v4"];
const FILM = [
	...SHOTS.map((id, i) => ({ do: "place", media: `m${i + 1}`, kind: "video", length: FILES[i].seconds, duration: 3, insert: true, id, name: `Shot ${i + 1}` })),
	...["HOOK", "MIDDLE", "END"].map((text, i) => ({ do: "text.add", text, start: [0, 4, 9][i], duration: 2, id: `t${i + 1}` })),
	{ do: "place", media: "s1", kind: "audio", length: 11, duration: 11, start: 0, id: "song" },
];
const gone = (clip) => ({ do: "delete", clip });
/** What an AI does, by what it is. */
const EDITS = {
	"a clip less": [{ ...gone("v2"), ripple: true }],
	"a part cut out": [{ do: "cut", from: 2, to: 5 }],
	"a part cut out beside the song": [{ do: "cut", from: 2, to: 5, keep: ["a1"] }],
	"half a clip": [{ do: "split", clip: "v2", at: 4 }, { ...gone("a1"), ripple: true }],
	"faster": [{ do: "speed", clip: "v2", rate: 2, ripple: true }],
	"a ramp": [{ do: "ramp", clip: "v2", kind: "slow-moment", at: 4, ripple: true }],
	"transitions": [{ do: "looks.transition", clip: "v2", kind: "dissolve" }, { do: "looks.transition", clip: "v3", kind: "dissolve" }],
	"another order": [{ do: "move", clip: "v1", start: 7, insert: true }, { do: "move", clip: "v3", start: 0, insert: true }],
	"a compound clip": [{ do: "compound", clips: ["v2", "v3"], name: "In" }],
	"a group": [{ do: "group", clips: ["t1", "v1"] }],
	"an effect": [{ do: "looks.effect", clip: "v1", effect: "blur" }, { do: "looks.opacity", clip: "v2", opacity: 0.5 }],
	"animations": [{ do: "animation.animate", clip: "t1", in: "pop" }, { do: "animation.zoom", clip: "v1", at: 1 }],
	"another track": [{ do: "move", clip: "t2", track: "new" }, { do: "move", clip: "t1", start: 2 }],
	"a still": [{ do: "freeze", clip: "v2", at: 4, image: "still" }],
	"words and looks": [{ do: "text.style", clip: "t1", color: "#ff0000" }, { do: "text", clip: "t2", text: "LONGER WORDS HERE" }],
	"the song": [{ do: "sound.set", clip: "song", volume: -9, fadeIn: 1, fadeOut: 2 }],
	"finer cuts": [{ do: "roll", clip: "v2", by: 0.5, edge: "end" }, { do: "slip", clip: "v3", by: 1 }, { do: "slide", clip: "v2", by: -0.5 }],
	"all of it anew": [...SHOTS.map(gone), ...FILM.map((op) => ({ ...op, id: `${op.id}-new` }))],
	"all of it anew by the same names": [...[...SHOTS, "t1", "t2", "t3", "song"].map(gone), ...FILM.toReversed().map((op) => (op.start === undefined ? op : { ...op, start: op.start + 1 }))],
};
/** What a person does after it, with the clip it is about. */
const THEIRS = [["t3", { do: "text.style", clip: "t3", color: "#00ff00" }], ["t3", { do: "text", clip: "t3", text: "MINE" }]];

/** All clips by scene and id, each with its track. In which order a track lists its clips says nothing. */
function clipsIn(text) {
	const all = {};
	for (const { id: scene, tracks } of JSON.parse(text).scenes)
		for (const { id: on, elements } of [...tracks.overlay, tracks.main, ...tracks.audio]) for (const clip of elements) all[`${scene}/${clip.id}`] = { ...clip, on };
	return all;
}

for (const closes of [false, true])
	test(`the film is what it was before the AI${closes ? ", on a main track that closes its gaps" : ""}`, TIME, async () => {
		for (const [what, edits] of Object.entries(EDITS)) {
			for (const theirs of [[], THEIRS]) {
				const host = makeHost();
				if (host.ready) await host.ready;
				const empty = project("Short", [scene("s", "Main scene", [], track("m", "Main track", "video", []), [], { isMain: true })]);
				empty.settings = { ...empty.settings, ripplesMain: closes };
				assert.equal(host.open(JSON.stringify(empty), { as: "writer", writer: "agent", seen: 0, next: 1 }).ok, true);
				const list = new ChangeList();
				const now = () => host.save().text.slice();
				const send = ({ do: name, ...fields }, by) => {
					const before = now();
					const answer = host.message(name.includes(".") ? name : `agent.${name}`, fields, undefined, "strict");
					assert.equal(answer.ok, true, `${what}, ${name}: ${answer.why}`);
					for (const step of answer.send ?? []) by?.(JSON.parse(toText(step)), () => before);
				};
				for (const op of FILM) send(op);
				const before = toText(now());
				for (const op of edits) send(op, (...step) => list.agent(...step));
				const laid = toText(now());
				// A clip that the AI took away is none to change.
				const done = theirs.filter(([clip]) => clipsIn(laid)[`s/${clip}`] && !what.startsWith("all of it anew by"));
				for (const [, op] of done) send({ ...op, person: true }, (step) => list.person(step));
				const changesOf = (text) => host.message("review.changes", {}, text).got.changes;
				const rows = list.rows(changesOf);
				assert.ok(rows.length, `${what}: nothing in the list`);
				const [fields, text] = list.all(rows);
				const answer = host.message("review.back_all", { ...fields, person: true }, text, "forced");
				assert.equal(answer.ok, true, `${what}: ${answer.why}`);
				const after = clipsIn(toText(now()));
				const want = clipsIn(before);
				if (done.length) {
					assert.deepEqual([after["s/t3"].params.content, after["s/t3"].params.color], ["MINE", "#00ff00"], `${what}: what the person wrote`);
					// Where the AI moved that clip, the person changed it too: it stays, and is asked about.
					const stays = rows.some((row) => row.mine && keyOfRow(row) === "s\nt3");
					for (const key of ["params", "name", "humanFields", ...(stays ? ["startTime", "on"] : [])]) want["s/t3"][key] = after["s/t3"][key];
				}
				assert.deepEqual(JSON.parse(JSON.stringify(after)), JSON.parse(JSON.stringify(want)), `${what}${done.length ? ", with what the person did" : ""}`);
				assert.equal(host.undo("forced").ok, true);
				host.dispose?.();
			}
		}
	});

test("what a person made of a clip of the AI stays when all else goes, also when the AI only moved it along since", TIME, async () => {
	const host = makeHost();
	if (host.ready) await host.ready;
	assert.equal(host.open(JSON.stringify({ ...project("Short", [scene("s", "Main scene", [], track("m", "Main track", "video", []), [], { isMain: true })]) }), { as: "writer", writer: "agent", seen: 0, next: 1 }).ok, true);
	const list = new ChangeList();
	const changesOf = (text) => host.message("review.changes", {}, text).got.changes;
	const send = ({ do: name, ...fields }, by) => {
		const before = host.save().text.slice();
		const answer = host.message(name.includes(".") ? name : `agent.${name}`, fields, undefined, "strict");
		assert.equal(answer.ok, true, `${name}: ${answer.why}`);
		for (const step of answer.send ?? []) by(JSON.parse(toText(step)), () => before);
	};
	const ai = (...ops) => ops.forEach((op) => send(op, (...step) => list.agent(...step)));
	const person = (...ops) => ops.forEach((op) => send({ ...op, person: true }, (step) => list.person(step)));
	const words = () => Object.values(clipsIn(toText(host.save().text))).map(({ id, params }) => `${id} ${params.content ?? ""}`.trim()).sort().join(", ");
	ai(...FILM);
	person({ do: "text", clip: "t3", text: "MINE" }, { do: "text", clip: "t2", text: "MINE TOO" });
	// As the editor moves it: with the mark of a person.
	const moved = host.run("Move", [{ do: "setClip", scene: "s", id: "t1", set: "start", to: 1.5 * 120000 }, { do: "setClip", scene: "s", id: "t1", set: "humanFields", to: ["start"] }]);
	assert.equal(moved.ok, true, moved.why);
	for (const step of moved.send) list.person(JSON.parse(toText(step)));
	// Each of the three is asked about by itself.
	assert.deepEqual(list.rows(changesOf).filter((row) => row.mine).map(({ clip }) => clip).sort(), ["t1", "t2", "t3"]);
	// Cut short, along with the film, and taken away.
	ai({ do: "cut", from: 0, to: 2, keep: ["a1"] }, { ...gone("t2"), over: true });
	const rows = list.rows(changesOf);
	assert.deepEqual(rows.filter(({ clip }) => /^t/.test(clip)).map(({ clip, how, name }) => `${clip} ${how} ${name}`), ["t1 changed HOOK", "t2 gone MINE TOO"]);
	const [fields, text] = list.all(rows);
	assert.equal(host.message("review.back_all", { ...fields, person: true }, text, "forced").ok, true);
	assert.equal(words(), "t1 HOOK, t2 MINE TOO, t3 MINE");
	host.dispose?.();
});

test("what the page did not see a person do stays, and so does a compound clip of the AI that they changed something in", TIME, async () => {
	const host = makeHost();
	if (host.ready) await host.ready;
	assert.equal(host.open(JSON.stringify(project("Short", [scene("s", "Main scene", [], track("m", "Main track", "video", []), [], { isMain: true })])), { as: "writer", writer: "agent", seen: 0, next: 1 }).ok, true);
	const list = new ChangeList();
	const send = ({ do: name, ...fields }, by) => {
		const before = host.save().text.slice();
		const answer = host.message(name.includes(".") ? name : `agent.${name}`, fields, undefined, "strict");
		assert.equal(answer.ok, true, `${name}: ${answer.why}`);
		for (const step of answer.send ?? []) by?.(JSON.parse(toText(step)), () => before);
	};
	const film = () => JSON.parse(toText(host.save().text));
	for (const op of FILM) send(op);
	const ai = (op) => send(op, (...step) => list.agent(...step));
	ai({ do: "text", clip: "t1", text: "LOOK" });
	ai({ do: "text.add", text: "INSIDE", start: 6.5, duration: 1, id: "n" });
	ai({ do: "compound", clips: ["n"], name: "In" });
	const inner = film().scenes.find(({ id }) => id !== "s");
	const inside = [...inner.tracks.overlay, inner.tracks.main, ...inner.tracks.audio].flatMap(({ elements }) => elements)[0].id;
	send({ do: "text", scene: inner.id, clip: inside, text: "MINE", person: true }, (step) => list.person(step));
	// In another window, or before this page was loaded again.
	send({ do: "text.add", text: "ELSEWHERE", start: 12, duration: 1, id: "e", person: true });
	send({ do: "text", clip: "t2", text: "THERE", person: true });
	send({ do: "delete", clip: "t3", person: true });
	const rows = list.rows((text) => host.message("review.changes", {}, text).got.changes);
	const [fields, text] = list.all(rows);
	const answer = host.message("review.back_all", { ...fields, person: true }, text, "forced");
	assert.equal(answer.ok, true, answer.why);
	const after = film();
	const all = Object.values(clipsIn(JSON.stringify(after)));
	assert.deepEqual(all.map(({ params }) => params.content).filter(Boolean).sort(), ["ELSEWHERE", "HOOK", "MINE", "THERE"]);
	assert.ok(JSON.stringify(after.scenes.find(({ id }) => id === "s")).includes(`"${inner.id}"`), "the compound clip still shows it");
	host.dispose?.();
});
