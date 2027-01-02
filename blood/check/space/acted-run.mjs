// People who act: a script goes in, keyframes come out, and with them in the project their hands are where they have to
// be. In Node: no browser, no graphics card. Everybody here is made of boxes.
//
//   SCRATCH=<a folder outside the repository, with core.wasm> PACKAGES=<node_modules with three> node acted-run.mjs

import fs from "node:fs";
import { register } from "node:module";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { areasOf } from "../../server/blocks/areas.js";
import { readBuilding } from "../../server/blocks/building.js";
import { looksOf, readPack } from "../../server/blocks/looks.js";
import { buildingGlb } from "../../server/blocks/model.js";
import { MADE_GAME, madeHouse, madeJar } from "../../server/tests/made-blocks.mjs";
import { dice, hall, ODD_PARTS, person } from "./made-up.mjs";
import { model, scene } from "./scenes.mjs";

const { SCRATCH: scratch, PACKAGES: packages } = process.env;
const three = pathToFileURL(path.join(packages, "three/")).href;
// As the import map of a page.
register(`data:text/javascript,${encodeURIComponent(`export const resolve = (name, context, next) => next(name === "three" ? "${three}build/three.module.js" : name.startsWith("three/addons/") ? "${three}examples/jsm/" + name.slice(13) : name, context);`)}`);
const { answer } = await import("../../web/space/answer.js");
const { readPlace } = await import("../../web/space/act/own-place.js");
const { openFilm } = await import("../../web/sources/film.js");

let failed = 0;
const check = (isRight, what, more = "") => {
	if (!isRight) failed++;
	console.log(`${isRight ? "ok    " : "FAILS "} ${what}${more ? `: ${more}` : ""}`);
};

const house = readBuilding(madeHouse());
const looks = looksOf("made up", [readPack(madeJar(MADE_GAME))]);
const inside = areasOf(house, looks).find(({ name }) => name === "inside");
const files = { "room.glb": Buffer.from(buildingGlb(house, looks, inside).glb), "plain.glb": person(), "odd.glb": person({ bones: "odd", size: 100 }), "caller.glb": person({ holds: ["Phone"] }), "dice.glb": dice(), "hall.glb": hall() };
const list = Object.keys(files).map((id) => ({ id, model: true, silent: true }));
const wasm = (await WebAssembly.instantiate(fs.readFileSync(path.join(scratch, "core.wasm")), {})).instance.exports;
wasm._initialize?.();

const SECOND = 120000;
/** The hall at half its size. */
const HALF = [["Floor", [5, 0.1, 4], [0, -0.05, 0]], ["WallLeft", [0.1, 1.5, 4], [-2.55, 0.75, 0]], ["WallRight", [0.1, 1.5, 4], [2.55, 0.75, 0]], ["Stage", [1.5, 0.2, 1], [0, 0.1, -1.25]]];
/** A canvas 640 by 360 is this many units high per pixel. */
const unit = (2 * 3.5 * Math.tan(Math.PI / 8)) / 360;
const ask = async (clips, reply, message) => {
	const film = openFilm(wasm, scene(clips), { scene: "s1", files: list });
	try {
		return await answer({ scene: "s1", ...reply }, { film, message, bytes: async (name) => files[name] });
	} finally {
		film.close();
	}
};
/** `odd`: names of clips whose bones have names of their own. */
const act = (clips, actions, { odd = [], people = [...new Set(actions.map(({ who }) => who))], ...more } = {}) =>
	ask(clips, { needs: ["acted"], people, actions, words: more.words }, { characters: odd.map((name) => ({ name, parts: ODD_PARTS })), ...more });
/** The clips with what was worked out, as `model` writes it. */
const having = (clips, acted) =>
	clips.map((clip) => ({
		...clip,
		animations: Object.fromEntries(
			Object.entries(acted[clip.id] ?? {}).map(([setting, rows]) => [
				setting,
				{ keys: rows.map(([seconds, value, how], i) => ({ id: `${i}:act`, time: Math.round(seconds * SECOND), value, segmentToNext: how === "hold" ? "step" : "linear", tangentMode: "flat" })) },
			]),
		),
	}));
/** Where limbs are, in units and y up: `{ "ann.HandR": Map second → [x, y, z] }`. */
const limbs = async (clips, of, from = 0, until = 4) => {
	const { points } = await ask(clips, { needs: ["points"], of: of.map((each) => each.replace(".", ".skin_of_")), from, until });
	return Object.fromEntries(of.map((each) => [each, new Map(points[each.replace(".", ".skin_of_")].map(([second, x, y, z]) => [second, [x * unit, -y * unit, z * unit]]))]));
};
const apart = (a, b) => Math.hypot(...a.map((value, i) => value - b[i]));
const most = (values) => Math.max(...values);
const at = (moments, second) => moments.get(second) ?? [...moments].reduce((best, each) => (Math.abs(each[0] - second) < Math.abs(best[0] - second) ? each : best))[1];
const said = (work) => work.then(() => "nothing", (e) => e.message);
const [ann, ben] = [model("ann", "plain.glb", { x: -60 }), model("ben", "odd.glb", { x: 60 })];

{
	const actions = (who) => [{ who, do: "wave", when: 0.5 }];
	const all = ["HandR", "HandL", "ForearmR", "Head", "ShinR", "ShinL"];
	const start = performance.now();
	const { acted, notes } = await act([ann], actions("ann"));
	console.log(`       a wave of 4 s took ${Math.round(performance.now() - start)} ms, ${Object.values(acted.ann).flat().length} keyframes`);
	check(!notes.length && Object.keys(acted).join() === "ann", "one waves: keyframes for one, and nothing to remark", String(notes));
	check(Object.values(acted.ann).every((rows) => rows.every(([second], i) => !i || second > rows[i - 1][0])), "no two keyframes of a setting at one time");
	check(JSON.stringify((await act([ann], actions("ann"))).acted) === JSON.stringify(acted), "the same script gives the same keyframes");
	const one = await limbs(having([ann], acted), all.map((each) => `ann.${each}`));
	const hand = [...one["ann.HandR"]];
	const head = at(one["ann.Head"], 0)[1];
	const [when, top] = hand.reduce((best, [second, [, y]]) => (y > best[1] ? [second, y] : best), [0, -9]);
	check(top > head && when > 0.5 && when < 3, "the hand goes over the head", `${(top - head).toFixed(2)} units above its middle at ${when} s`);
	check(apart(hand[0][1], hand.at(-1)[1]) < 0.12, "and comes back to the side", apart(hand[0][1], hand.at(-1)[1]).toFixed(3));
	const two = { people: ["ann"], odd: ["ben"] };
	const turned = await act([ann, ben], [{ who: "ann", do: "wave", when: 0.5, faces: "ben" }], two);
	check(JSON.stringify((await act([ann, ben], [{ who: "ann", do: "wave", when: 0.5, at: "ben" }], two)).acted) === JSON.stringify(turned.acted), "who waves at somebody turns to them");
	check(/actions\[0\]\.at: only for/.test(await said(act([ann], [{ who: "ann", do: "wave", when: 0.5, at: "the moon" }]))), "and at nothing that is there is refused");
	check(most([...one["ann.ShinL"].values()].map((each) => apart(each, at(one["ann.ShinL"], 0)))) < 0.05, "the feet stay where they are");

	// The same person with bones that are turned any way, a hundred times as large in its file.
	const other = { ...ben, params: ann.params };
	const theirs = await limbs(having([other], (await act([other], actions("ben"), { odd: ["ben"] })).acted), all.map((each) => `ben.${each}`));
	const off = most(all.flatMap((each) => [...one[`ann.${each}`]].map(([second, place]) => apart(place, at(theirs[`ben.${each}`], second)))));
	check(off < 0.03, "bones turned any way move just so", `at most ${off.toFixed(4)} units off`);

	const late = model("ann", "plain.glb", { x: -60 }, { start: 1, seconds: 3 });
	const { acted: lateActed } = await act([late], [{ who: "ann", do: "wave", when: 1.5 }]);
	const seconds = Object.values(lateActed.ann).flatMap((rows) => rows.map(([second]) => second));
	check(Math.min(...seconds) === 0 && most(seconds) <= 3.001, "keyframes have the seconds of the clip", `${Math.min(...seconds)} to ${most(seconds)}`);
	const { notes: unseen } = await act([late], [{ who: "ann", do: "wave", when: 0.5 }]);
	check(/^actions\[0\]: wave takes [\d.]+ s, and the first 0\.5 s of it is not seen: the clip of ann is there from 1 to 4 s$/.test(unseen[0]) && unseen.length === 1, "what of a gesture is outside the clip is told", unseen[0]);
	const { notes: seated } = await act([model("ann", "plain.glb", {}, { start: 3, seconds: 1 })], [{ who: "ann", do: "sit", when: 0 }]);
	check(/^actions\[0\]: sit is over at .*: only how it leaves them is seen$/.test(seated[0]), "one who sat down before is seen sitting", seated[0]);
	const lateHand = (await limbs(having([late], lateActed), ["ann.HandR"], 1))["ann.HandR"];
	const raised = (moments) => moments.find(([, [, y]]) => y > head)[0];
	check(Math.abs(raised([...lateHand]) - raised(hand) - 1) < 0.11, "a clip that begins later waves when the scene says", `up at ${raised([...lateHand])} s, a second earlier at ${raised(hand)} s`);
}
{
	const actions = [{ who: "ann", do: "tap", at: "ben", when: 1 }];
	const { acted, notes } = await act([ann, ben], actions, { odd: ["ben"], people: ["ann", "ben"] });
	const places = await limbs(having([ann, ben], acted), ["ann.HandR", "ann.HandL", "ben.ArmR", "ben.ArmL", "ben.Chest"]);
	const near = (second) => Math.min(...["ann.HandR", "ann.HandL"].flatMap((hand) => ["ben.ArmR", "ben.ArmL", "ben.Chest"].map((goal) => apart(at(places[hand], second), at(places[goal], second)))));
	const seconds = [...places["ann.HandR"].keys()];
	const least = seconds.reduce((best, second) => (near(second) < near(best) ? second : best));
	check(near(least) < 0.3 && near(0) > near(least) + 0.1 && Math.abs(least - 1) < 0.3, "a tap gets to the other one", `${near(least).toFixed(2)} units at ${least} s, ${near(0).toFixed(2)} at first${notes.length ? `; ${notes}` : ""}`);

	// Once more, from where they stand now.
	const again = await act(having([ann, ben], acted), actions, { odd: ["ben"], people: ["ann", "ben"] });
	const twice = await limbs(having([ann, ben], again.acted), Object.keys(places));
	const off = most(Object.entries(places).flatMap(([name, moments]) => [...moments].map(([second, place]) => apart(place, at(twice[name], second)))));
	check(off < 0.03, "acted again, it is the same and nobody has moved on", `at most ${off.toFixed(4)} units off`);
}
{
	const when = 1.5;
	const { acted } = await act([ann, ben], [{ who: "ben", do: "hit", at: "ann", when }], { odd: ["ben"], people: ["ben", "ann"] });
	const places = await limbs(having([ann, ben], acted), ["ben.HandR", "ben.HandL", "ann.Head", "ann.Chest"]);
	const near = (second) => Math.min(...["ben.HandR", "ben.HandL"].flatMap((hand) => ["ann.Head", "ann.Chest"].map((goal) => apart(at(places[hand], second), at(places[goal], second)))));
	check(near(when) < 0.45 && near(when - 0.5) > near(when) + 0.15, "a hit has landed at its moment", `${near(when).toFixed(2)} units, half a second before ${near(when - 0.5).toFixed(2)}`);
	const flies = most([...places["ann.Head"]].filter(([second]) => second > when && second < when + 0.8).map(([, place]) => apart(place, at(places["ann.Head"], when))));
	check(flies > 0.15, "and whoever is hit goes back", `${flies.toFixed(2)} units`);
	const all = ["Head", "Chest", "HandR", "HandL", "ShinR", "ShinL"].flatMap((each) => [`ann.${each}`, `ben.${each}`]);
	const landed = await limbs(having([ann, ben], acted), all, when, when + 2 / 30);
	const stirs = most(Object.values(landed).flatMap((moments) => [...moments.values()].map((place) => apart(place, moments.get(when)))));
	check(stirs < unit / 2, "as it lands both stand still, that picture and two more", `less than half a pixel, ${(stirs / unit).toFixed(2)}`);
	// The middle of both feet says where somebody stands.
	const stands = async (clips, second) => {
		const feet = await limbs(clips, ["ann.ShinR", "ann.ShinL"], second, second);
		const [right, left] = Object.values(feet).map((moments) => moments.get(second));
		return [(right[0] + left[0]) / 2, 0, (right[2] + left[2]) / 2];
	};
	const hit = having([ann, ben], acted);
	const [before, after, end] = [await stands(hit, when), await stands(hit, 2.1), await stands(hit, 3.9)];
	check(Math.abs(apart(before, end) - 0.55) < 0.06 && apart(after, end) < 0.12, "0.55 units away, and soon there", `${apart(before, end).toFixed(2)} units, 0.6 s after it landed ${apart(after, end).toFixed(2)} of it left`);
	const seated = having([ann, ben], (await act([ann, ben], [{ who: "ann", do: "sit", when: 0 }, { who: "ben", do: "hit", at: "ann", when }], { odd: ["ben"], people: ["ben", "ann"] })).acted);
	const stays = apart(await stands(seated, when), await stands(seated, 3.9));
	check(stays < 0.05, "whoever sits stays there", `${stays.toFixed(3)} units`);
}
{
	const box = model("box", "dice.glb", { x: 0, z: 60, scaleX: 0.2, scaleY: 0.2 });
	const { acted } = await act([ann, box], [{ who: "ann", do: "walk", to: "right", when: 0.5, until: 2.5 }]);
	const { "ann.Chest": chest, "ann.ShinL": left } = await limbs(having([ann, box], acted), ["ann.Chest", "ann.ShinL"]);
	check(at(chest, 4)[0] - at(chest, 0)[0] > 0.4 && !acted.box, "one walks to the right, and a thing stays as it is", `${(at(chest, 4)[0] - at(chest, 0)[0]).toFixed(2)} units`);
	check(most([...left.values()].map(([, y]) => y)) - at(left, 0)[1] > 0.02, "with steps");
	const words = [["hello", 0.4, 0.8], ["there", 0.9, 1.3]];
	const { acted: talks } = await act([ann], [{ who: "ann", do: "nod", when: 2 }], { lines: [{ who: "ann", says: "hello there" }], words });
	const mouth = Object.entries(talks.ann).filter(([setting]) => /^part\.Mouth\./.test(setting)).flatMap(([, rows]) => rows.map(([second]) => second)).filter((second) => second > 0);
	check(mouth.length > 3 && Math.min(...mouth) > 0.2 && Math.min(...mouth) < 0.9, "a mouth moves with the words that were heard", `${mouth.length} keyframes from ${Math.min(...mouth)} s`);
	// A scene that plays its kept script again is asked with the answer's lines, not the message's.
	const kept = await ask([ann], { needs: ["acted"], people: ["ann"], actions: [{ who: "ann", do: "nod", when: 2 }], words, lines: [{ who: "ann", says: "hello there" }] }, { again: true });
	check(JSON.stringify(kept.acted) === JSON.stringify(talks), "the script a scene has kept gives the same");
	const caller = model("ann", "caller.glb", { x: -60 });
	const { acted: calls } = await act([caller], [{ who: "ann", do: "take-out", what: "Phone", when: 1 }]);
	const shown = calls.ann["part.Phone.visible"];
	check(shown?.length === 2 && shown[0][1] === false && shown[1][1] === true && Math.abs(shown[1][0] - 1) < 0.4, "a thing its file has is seen from when it is taken out", JSON.stringify(shown));
}
{
	// In a room of a building: its file says where the chest is. The room is moved, turned and made larger, and so is
	// everybody in it.
	const [turnY, size] = [25, 1.5];
	const room = model("room", "room.glb", { modelPlacement: "file", modelScale: size, x: 40, z: -30, turnY });
	const by = (turnY * Math.PI) / 180;
	const placed = ({ x, z }) => [40 * unit + (x * Math.cos(by) + z * Math.sin(by)) * size, (-x * Math.sin(by) + z * Math.cos(by)) * size - 30 * unit];
	const [x, z] = placed(inside.spots.middle);
	const one = model("ann", "plain.glb", { modelPlacement: "file", modelScale: size, x: x / unit, z: z / unit, turnY });
	const { acted, notes } = await act([room, one], [{ who: "ann", do: "walk", to: "chest", when: 0.3, until: 2 }, { who: "ann", do: "look", at: "chest", when: 2.4 }]);
	const { "ann.ShinR": right, "ann.ShinL": left, "ann.Head": head } = await limbs(having([room, one], acted), ["ann.ShinR", "ann.ShinL", "ann.Head"]);
	const feet = [0, 2].map((axis) => (at(right, 3.9)[axis] + at(left, 3.9)[axis]) / 2);
	const wanted = placed(inside.spots.chest);
	const off = Math.hypot(feet[0] - wanted[0], feet[1] - wanted[1]);
	check(off < 0.2 * size && !acted.room && !notes.length, "in a room of a building one walks to its chest by name", `${off.toFixed(2)} units off, after ${Math.hypot(wanted[0] - x, wanted[1] - z).toFixed(2)}${notes.length ? `; ${notes}` : ""}`);
	check(at(head, 3.9)[1] > 1, "and stands there");
	const lost = await said(act([room, one], [{ who: "ann", do: "walk", to: "attic", when: 1 }]));
	check(/attic/.test(lost) && /chest/.test(lost) && /door/.test(lost), "the places of the room are told", lost.slice(0, 200));
}
{
	const { spots, walls, roof } = readPlace(files["hall.glb"]);
	const is = (spot, x, z, y = 0) => near3(spot.x, x) && near3(spot.z, z) && near3(spot.y, y);
	const near3 = (a, b) => Math.abs(a - b) < 0.01;
	check(Object.keys(spots).join() === "WallBack,WallLeft,WallRight,Door,Table,Stage,Window,Corner" && !roof && near3(walls.side, 4.7) && near3(walls.back, -3.7), "the named parts and empties of a place are its spots, and it has walls", JSON.stringify(walls));
	check(spots.Door.z > -3.9 && spots.Door.z < -3 && Math.abs(spots.Door.x - 2) < 0.6 && near3(spots.Door.looks.y, 1), "one stands before a door, and looks at it", JSON.stringify(spots.Door));
	check(is(spots.Stage, 0, -2.5, 0.4) && Math.hypot(spots.Table.x + 3, spots.Table.z + 1) > 0.9 && near3(spots.Table.y, 0), "on a low stage, and before a table", JSON.stringify([spots.Stage, spots.Table]));
	check(is(spots.Window, -4.5, 1) && is(spots.Corner, 4, 3), "an empty is where it is, on the floor under it");
	const high = readPlace(hall([["Floor", [10, 0.2, 8], [0, -0.1, 0]], ["Step", [2, 0.2, 1], [0, 0.1, -3]], ["Top", [1.6, 0.1, 0.9], [-3, 0.85, -1]], ["Awning", [2, 0.1, 1], [3, 2.5, -2]], ["Block", [3, 1, 2], [0, 0.5, 2.5]]], [["Up", [0, 1, 2.5]]]));
	check(is(high.spots.Step, 0, -3, 0.2) && ["Top", "Awning", "Block"].every((name) => near3(high.spots[name].y, 0)) && is(high.spots.Up, 0, 2.5, 1), "a table top, a thin roof and a block are stood before; an empty on the block is up there", JSON.stringify(high.spots));
	const small = readPlace(hall(HALF, [["Window", [-2.25, 0.75, 0.5]]]), 2);
	check(near3(small.spots.Stage.y, 0.2) && near3(small.walls.side, 2.35), "a file in other units has the same", JSON.stringify(small.walls));
	const roofed = readPlace(hall([["Floor", [10, 0.2, 8], [0, -0.1, 0]], ["Roof", [10, 0.2, 8], [0, 3, 0]]], []));
	check(roofed.roof && !roofed.walls && !Object.keys(roofed.spots).length, "a roof is told, and what is all of the place is no spot");

	const set = model("hall", "hall.glb", { modelPlacement: "file", turnY: 0 });
	const one = model("ann", "plain.glb", { modelPlacement: "file", x: 1 / unit, z: 1 / unit });
	const go = [{ who: "ann", do: "walk", to: "Stage", when: 0.3, until: 2.2 }, { who: "ann", do: "point", at: "hall.Door", when: 2.6 }];
	const { acted, notes } = await act([set, one], go);
	const { "ann.Body": way } = await limbs(having([set, one], acted), ["ann.Body"], 0, 3.9);
	const [first, last] = [at(way, 0), at(way, 3.9)];
	check(Math.hypot(last[0], last[2] + 2.5) < 0.2 && near3(Math.round((last[1] - first[1]) * 20) / 20, 0.4) && !notes.length, "one walks onto the stage and stands up there", `${last.map((each) => each.toFixed(2))} after ${first.map((each) => each.toFixed(2))}; ${notes}`);
	const climbs = [...way.values()].map(([, y]) => y);
	check(most(climbs.slice(1).map((y, i) => Math.abs(y - climbs[i]))) < 0.16, "without a jump", most(climbs.slice(1).map((y, i) => Math.abs(y - climbs[i]))).toFixed(2));
	const under = await act([set, one], [{ who: "ann", do: "walk", to: "Table", when: 0.3 }]);
	const { "ann.Body": flat } = await limbs(having([set, one], under.acted), ["ann.Body"], 0, 3.9);
	check(Math.abs(at(flat, 3.9)[1] - at(flat, 0)[1]) < 0.06, "before a table they stay on the floor", (at(flat, 3.9)[1] - at(flat, 0)[1]).toFixed(3));
	const lost = await said(act([set, one], [{ who: "ann", do: "walk", to: "Attic", when: 1 }]));
	check(/Attic/.test(lost) && /Door/.test(lost) && /middle|left/.test(lost), "the spots of a place are told", lost.slice(0, 260));
}
{
	// A card goes from hand to hand. It is a clip of its own, and is where the hand is that has it.
	const actions = [{ who: "ann", do: "take-out", what: "Card", when: 0.5 }, { who: "ann", do: "give", at: "ben", when: 1.6 }];
	const things = [{ name: "Card", model: "dice.glb", size: 0.3 }];
	const cards = (carried) => carried.map((each, i) => model(`card${i}`, each.media, each.params, { start: each.start, seconds: each.seconds, name: each.name }));
	const { acted, carried, notes } = await act([ann, ben], actions, { odd: ["ben"], people: ["ann", "ben"], things });
	check(carried.length === 1 && carried[0].start > 0.5 && carried[0].start + carried[0].seconds > 3.99 && !notes.length, "a thing in a hand is a clip from when it is taken out", `${carried[0].start} s, for ${carried[0].seconds} s`);
	const clips = [...having([ann, ben], acted), ...having(cards(carried), { card0: carried[0].acted })];
	const { points } = await ask(clips, { needs: ["points"], of: ["card0.dice", "ann.skin_of_HandR", "ben.skin_of_HandR"], from: 1, until: 3.9 });
	const [card, hers, his] = Object.values(points).map((rows) => new Map(rows.map(([second, x, y, z]) => [second, [x * unit, y * unit, z * unit]])));
	const off = (hand, from, until) => most([...card].filter(([second]) => second >= from && second <= until).map(([second, place]) => apart(place, hand.get(second))));
	check(off(hers, 1, 1.6) < 0.3 && off(his, 2.8, 3.9) < 0.3, "it is in one hand, and then in the other", `at most ${off(hers, 1, 1.6).toFixed(2)} and ${off(his, 2.8, 3.9).toFixed(2)} units from its middle`);
	const passing = [...card].filter(([second]) => second > 2.1 && second < 2.8).map(([, place]) => place);
	const step = most(passing.slice(1).map((place, i) => apart(place, passing[i])));
	check(step < 0.2, "from hand to hand without a jump", `${step.toFixed(2)} units in 0.05 s at most`);
	// The clip of the last time is there when they act again: it goes away with that acting, and is no thing of the scene.
	const again = await act(clips.map((clip) => (clip.id === "card0" ? { ...clip, params: { ...clip.params, "model.carried": true } } : clip)), actions, { odd: ["ben"], people: ["ann", "ben"], things });
	check(JSON.stringify(again.carried) === JSON.stringify(carried), "acted again, it is carried again");
	const short = await act([ann, ben], [{ who: "ann", do: "give", what: "Card", at: "ben", when: 1.6 }], { odd: ["ben"], people: ["ann", "ben"], things: [{ name: "Card", media: "dice.glb", size: 0.3 }] });
	check(short.carried?.length === 1 && short.carried[0].start === 0 && !short.notes.length, "whoever gives a thing that nobody took out has it from the beginning", `${short.carried?.[0]?.start} s`);
	const idle = await act([ann], [{ who: "ann", do: "wave", when: 1 }], { things });
	check(!idle.carried && /^Card is in nobody's hand/.test(idle.notes[0]), "a thing nobody takes is not shown, and that is said", idle.notes[0]);
}
{
	const wave = [{ who: "ann", do: "wave", when: 0.5 }];
	// Each begins in its turn: a refusal nobody waits for yet ends the run.
	const reasons = [
		["a wave before the clip is there", () => act([model("ann", "plain.glb", {}, { start: 3, seconds: 1 })], wave), /^This cannot be acted\. actions\[0\]: wave goes from 0\.5 to [\d.]+ s, and the clip of ann is there from 3 to 4 s\.$/],
		["and one after it", () => act([model("ann", "plain.glb", {}, { start: 0, seconds: 1 }), ben], [{ ...wave[0], when: 2 }]), /wave begins at 2 s, and the clip of ann is there from 0 to 1 s/],
		["one without joints", () => act([model("ann", "dice.glb")], wave), /^"ann" cannot act: /],
		["one who lies", () => act([model("ann", "plain.glb", { turnX: 80 })], wave), /^"ann" leans or lies\. Stand them upright first\.$/],
		["one who is attached to a clip", () => act([{ ...ann, attachedTo: { to: ["ben"] } }, ben], wave), /^"ann" is attached to another clip/],
		["a thing the file has not", () => act([ann], [{ who: "ann", do: "take-out", what: "Phone", when: 1 }]), /has no Phone to hold/],
		["a thing nobody sent", () => act([ann], [{ who: "ann", do: "take-out", what: "Key", when: 1 }]), /no "Key"\. Pick one of .*, or send its file: "things": \[\{"name": "Key", "media": /],
		["a thing out of an empty hand", () => act([ann, ben], [{ who: "ann", do: "give", at: "ben", when: 1 }], { odd: ["ben"], people: ["ann", "ben"], things: [{ name: "Key", media: "dice.glb" }] }), /ann holds nothing at 1\.0 s\. Send \{"who":"ann","do":"take-out","what":"Key","when":0\.5\} before it/],
		["a thing with fields it has not", () => act([ann], wave, { things: [{ name: "Key", model: "dice.glb", hue: 3, grip: "teeth" }] }), /things\[0\] has no hue: .*things\[0\]\.grip: pinch /],
		["a thing whose name is taken", () => act([ann], wave, { things: [{ name: "Ann", model: "dice.glb" }] }), /things\[0\]\.name: Ann is in this scene already/],
		["somebody who is not there", () => act([ann], [{ who: "ann", do: "tap", at: "cid", when: 1 }]), /cid/],
	];
	for (const [what, work, wanted] of reasons) {
		const reason = await said(work());
		check(wanted.test(reason), what, reason);
	}
}
console.log(failed ? `${failed} failed` : "all passed");
process.exit(failed ? 1 : 0);
