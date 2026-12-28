// What descriptions from before shots of things, one camera, places of one's own and looks give: the same as then.
// Made-up people, lines and boxes. A sum that differs names the clip that changed; when the change is meant, put in
// the sum the failure shows.
import { expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { buildPlace, PLACE_NAMES } from "@/model3d/blocky-place";
import { emptyGeometry, GlbWriter } from "@/model3d/glb-writer";
import { readOwnThing } from "@/model3d/own-thing";
import { trianglesOf } from "@/model3d/surface";
import type { Heard } from "./said";
import { buildAnimation, readAnimation } from "./script";

const heard = (text: string, step = 0.4): Heard[] => text.split(" ").map((word, i) => ({ text: word, start: 0.3 + i * step, end: 0.3 + i * step + step * 0.8 }));
function boxFile([width, height, depth]: number[], middle = [0, height / 2, 0]): Uint8Array {
	const file = new GlbWriter(), geometry = emptyGeometry();
	for (const x of [-0.5, 0.5]) for (const y of [-0.5, 0.5]) for (const z of [-0.5, 0.5]) { geometry.pos.push(x, y, z); geometry.normal.push(0, 0, 1); geometry.uv.push(0, 0); }
	geometry.idx.push(0, 1, 2, 1, 3, 2, 4, 6, 5, 5, 6, 7, 0, 4, 1, 1, 4, 5, 2, 3, 6, 3, 7, 6, 0, 2, 4, 2, 6, 4, 1, 5, 3, 3, 5, 7);
	return file.finish({ asset: { version: "2.0" }, scene: 0, scenes: [{ nodes: [0] }], nodes: [{ name: "Box", mesh: 0, translation: middle, scale: [width, height, depth] }], meshes: [{ primitives: [file.primitive(geometry, 0)] }], materials: [{}] });
}
const files = { Ticket: boxFile([0.2, 0.36, 0.01]), Machine: boxFile([0.8, 1.7, 0.6]) }, owns = { Ticket: readOwnThing(files.Ticket), Machine: readOwnThing(files.Machine, { stands: true }) };
const shapes = new Map(PLACE_NAMES.map((name) => [name as string, [trianglesOf(buildPlace(name))!]]));
const assets = { character: (name: string) => ({ mediaId: name }), place: (name: string) => ({ mediaId: name, shape: shapes.get(name) }), sky: (name: string) => ({ mediaId: name }), thing: (name: string) => ({ mediaId: name, own: owns[name as "Ticket"], shape: name === "Machine" ? trianglesOf(files.Machine) : null }) };
const talk = "where is your homework the dog ate it we have no dog and now you tell me this is all a lie stop it right now";
const lines = [{ who: "Dad", says: "where is your homework" }, { who: "Ann", says: "the dog ate it" }, { who: "Dad", says: "we have no dog" }, { who: "Ann", says: "and now you tell me this is all a lie" }, { who: "Dad", says: "stop it right now" }];
const SAMPLES: Record<string, { input: object; canvas?: { width: number; height: number }; names?: string[]; words?: string }> = {
	planned: { input: { lines, scenes: [{ place: "yard", cast: [{ who: "Ann", at: "left" }, { who: "Dad", at: "right" }], actions: [{ who: "Dad", do: "shout", when: "stop it" }, { who: "Ann", do: "shocked", when: "right now" }] }] } },
	"planned-wide": { canvas: { width: 1920, height: 1080 }, input: { lines, scenes: [{ place: "room", cast: [{ who: "Ann", at: "left" }, { who: "Dad", at: "right" }] }, { from: "and now", place: "street", cast: [{ who: "Ann", at: "middle" }, { who: "Dad", at: "back" }], actions: [{ who: "Dad", do: "walk", to: "right", when: "this is" }] }] } },
	shots: { input: { lines, scenes: [
		{ place: "house", cast: [{ who: "Ann", at: "left" }, { who: "Dad", at: "right", holds: "Phone" }], actions: [{ who: "Dad", do: "offer", when: "homework" }, { who: "Ann", do: "take", when: "ate it" }], shots: [{ shot: "far" }, { shot: "two", when: "your", move: "in" }, { shot: "hand", on: ["Dad", "Ann"], when: "homework" }, { shot: "over-shoulder", on: "Ann", when: "ate" }] },
		{ from: "we have", place: "stage", light: "neon", cast: [{ who: "Dad", at: "left" }, { who: "Ann", at: "right" }], shots: [{ shot: "face", on: "Dad", lens: "wide", angle: "low", move: "jolt" }, { shot: "close", on: "Ann", when: "and now", move: "orbit-left" }, { shot: "wide", when: "this is", move: "handheld" }, { shot: "close", on: "Dad", when: "stop", lens: "long", angle: "high", move: "out" }] },
	] } },
	things: { input: { lines, things: [{ name: "Ticket", model: "t.glb" }, { name: "Machine", model: "m.glb" }], scenes: [{ place: "street", cast: [{ who: "Ann", at: "left", holds: "Ticket" }, { who: "Dad", at: "middle" }], things: [{ what: "Machine", at: "right", faces: "half-left" }], actions: [{ who: "Ann", do: "walk", to: "front", when: "your" }, { who: "Ann", do: "insert", at: "Machine", when: "the dog" }, { who: "Dad", do: "tap", at: "Machine", when: "and now" }, { who: "Dad", do: "point", at: "Machine", when: "stop" }], shots: [{ shot: "wide" }, { shot: "hand", on: "Ann", when: "the dog" }, { shot: "close", on: "Dad", when: "we have" }, { shot: "hand", on: "Dad", when: "and now" }, { shot: "two", when: "stop" }] }] } },
	"things-planned": { canvas: { width: 1920, height: 1080 }, input: { lines, things: [{ name: "Ticket", model: "t.glb" }, { name: "Machine", model: "m.glb" }], scenes: [{ place: "yard", cast: [{ who: "Ann", at: "left", holds: "Ticket" }, { who: "Dad", at: "middle" }], things: [{ what: "Machine", at: "right", faces: "half-left" }], actions: [{ who: "Ann", do: "insert", at: "Machine", when: "the dog" }, { who: "Dad", do: "tap", at: "Machine", when: "and now" }] }] } },
	alone: { names: ["Ann"], words: "this is a story about a tower that fell", input: { scenes: [{ place: "studio", cast: [{ who: "Ann", at: "middle" }], actions: [{ who: "Ann", do: "point-at-camera", when: "a story" }, { who: "Ann", do: "sit", when: "about" }] }] } },
};


/** One short sum for each clip, its numbers to four places: of each scene without its clips, of each clip in it, and of the captions, shots and notes. */
const sum = (value: unknown) => createHash("sha256").update(JSON.stringify(value, (_, each) => (typeof each === "number" ? Math.round(each * 1e4) / 1e4 : each))).digest("hex").slice(0, 10);
const SUMS: Record<string, Record<string, string>> = {
	planned: { "scene-1": "bc9ee710fc", "scene-1-camera-1": "6571d317b9", "scene-1-camera-2": "8dc5a5f0f2", "scene-1-camera-3": "d6c615b270", "scene-1-camera-4": "11f1b59f54", "scene-1-camera-5": "6e67edf8e9", "scene-1-camera-6": "d8ced606a0", "scene-1-light-1": "7fad3f84f2", "scene-1-light-2": "b0ad7ee20f", "scene-1-1-ann": "a051dd9fb2", "scene-1-2-dad": "8b592e6d3e", "scene-1-place": "344498bb72", "scene-1-sky": "d9e3c4812c", "rest": "258302992d" },
	"planned-wide": { "scene-1": "31467f7f1a", "scene-1-camera-1": "bfee506cef", "scene-1-camera-2": "2e821d220b", "scene-1-camera-3": "4ac5bfc215", "scene-1-light-1": "b96f7619ef", "scene-1-light-2": "3eb62c7d49", "scene-1-1-ann": "c76fa19c42", "scene-1-2-dad": "aa3b1caaed", "scene-1-place": "5653c20a38", "scene-1-sky": "3350cc2fb6", "scene-2": "76b9e78c31", "scene-2-camera-1": "477ad1bac2", "scene-2-camera-2": "ec1b716eae", "scene-2-camera-3": "e412ef34a7", "scene-2-light-1": "2100fd777b", "scene-2-light-2": "e33553db42", "scene-2-1-ann": "201f454d43", "scene-2-2-dad": "e00fdcca6e", "scene-2-place": "36205367e7", "scene-2-sky": "efccc8b83b", "rest": "a998c16173" },
	shots: { "scene-1": "b2b589ffcf", "scene-1-camera-1": "bc8dcf53b5", "scene-1-camera-2": "e66300e3b5", "scene-1-camera-3": "dba4fea484", "scene-1-camera-4": "1c4e03417d", "scene-1-light-1": "ce05ddd02f", "scene-1-light-2": "709cc4fe76", "scene-1-1-ann": "4ed8eb28fe", "scene-1-2-dad": "430ecb3ad5", "scene-1-place": "ac74bc579a", "scene-1-sky": "953006d571", "scene-2": "8c43df8940", "scene-2-camera-1": "1ff078e414", "scene-2-camera-2": "4cb437d936", "scene-2-camera-3": "58c0c8e697", "scene-2-camera-4": "9143ed79b7", "scene-2-light-1": "3ff849fbd5", "scene-2-light-2": "df4d6ccbca", "scene-2-light-3": "8f8b46e418", "scene-2-1-dad": "dd11fbd40b", "scene-2-2-ann": "8a952c6163", "scene-2-place": "ab948f54ee", "scene-2-sky": "440fee8e22", "rest": "485d189695" },
	things: { "scene-1": "b29f344e11", "scene-1-camera-1": "f61bd4703e", "scene-1-camera-2": "a91b134dcd", "scene-1-camera-3": "4164b40b3a", "scene-1-camera-4": "29493d1759", "scene-1-camera-5": "eedf5d3712", "scene-1-light-1": "bd6e4986e5", "scene-1-light-2": "61b6e4c2b4", "scene-1-1-ann": "aea121facd", "scene-1-2-dad": "8752bb3d72", "scene-1-thing-ticket-1": "ba7e44de7c", "scene-1-thing-machine": "533b483e91", "scene-1-place": "42d9064a4c", "scene-1-sky": "7a26773e2e", "rest": "26747ad9bb" },
	"things-planned": { "scene-1": "7c805f0e1f", "scene-1-camera-1": "379ae4fe0d", "scene-1-camera-2": "768c373e0c", "scene-1-camera-3": "3132425e27", "scene-1-camera-4": "10919df654", "scene-1-camera-5": "a551e48fa6", "scene-1-camera-6": "07b862346a", "scene-1-light-1": "acb711575e", "scene-1-light-2": "c6743cc813", "scene-1-1-ann": "cd52073b20", "scene-1-2-dad": "c35aa543d8", "scene-1-thing-ticket-1": "497f27a1b4", "scene-1-thing-machine": "a411d8a3b6", "scene-1-place": "836c312469", "scene-1-sky": "8ef7eace07", "rest": "cbb30260cb" },
	alone: { "scene-1": "4b10c84009", "scene-1-camera-1": "1aacf7c7e2", "scene-1-camera-2": "101ca27438", "scene-1-light-1": "2f8d4599cc", "scene-1-light-2": "d5914635ed", "scene-1-light-3": "81ce7aabeb", "scene-1-light-4": "3c4c6b4207", "scene-1-1-ann": "27f077ca1a", "scene-1-place": "b29fb018a9", "scene-1-sky": "abdc4cdf2c", "rest": "92223cca46" },
};

for (const [name, { input, canvas = { width: 1080, height: 1920 }, names = ["Ann", "Dad"], words = talk }] of Object.entries(SAMPLES)) test(`an older description gives what it gave: ${name}`, () => {
	const said = heard(words), { animation, problems } = readAnimation(input, names, { heard: said, length: said.at(-1)!.end + 0.5, things: ["Ticket", "Machine"], partsOf: () => ["Box"] });
	expect(problems).toEqual([]);
	const { scenes, ...rest } = buildAnimation(animation, { canvas, assets, id: name }), short = (id?: string) => (id ?? "").replace(`${name}-`, "");
	expect(Object.fromEntries([...scenes.flatMap(({ compound, ...scene }) => [[short(scene.agent_id), sum(scene)], ...compound!.elements!.map((clip) => [short(clip.agent_id), sum(clip)])]), ["rest", sum(rest)]])).toEqual(SUMS[name]);
});
