// Models made from a few words or a picture: blocky characters, places to stand in, and faces of stickers.
import assert from "node:assert/strict";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { test } from "node:test";
import { deflateSync } from "node:zlib";
import { glbJsonRange } from "../../web/space/act/glb.js";
import { readOwnCharacter } from "../../web/space/act/figure.js";
import { readPlace } from "../../web/space/act/own-place.js";
import { Agents } from "../agents.js";
import { drawnFace } from "../blocks/drawn-face.js";
import { readPack } from "../blocks/face-pack.js";
import { glbOf } from "../blocks/glb.js";
import { personOf } from "../blocks/person.js";
import { encodePng } from "../blocks/png.js";
import { readPng } from "../blocks/read-png.js";
import { faultOfSet, SET_NAMES, setOf, SKY_NAMES } from "../blocks/sets.js";
import { drawSkin, faceOn, faultOf, isSlim } from "../blocks/skin.js";
import { SLOTS, withStickers } from "../blocks/stickers.js";
import { characterFile } from "../characters.js";
import { Files } from "../files.js";
import { madeModel } from "../made-models.js";
import { Outside } from "../outside.js";
import { makeRooms, REAL, tempRoot } from "./setup.mjs";

const jsonOf = (glb) => {
	const { from, to } = glbJsonRange(glb);
	return JSON.parse(new TextDecoder().decode(glb.subarray(from, to)));
};
const namesOf = (glb) => jsonOf(glb).nodes.flatMap(({ name }) => name ?? []);
const free = async (name) => new Uint8Array(await characterFile(name));
/** A picture of one color. */
const plain = (width, height, color = [200, 30, 40, 255]) => encodePng({ width, height, rgba: new Uint8Array(width * height * 4).map((_, i) => color[i % 4]) });

test("a skin is drawn from a few words, and has a face that is found again", () => {
	for (const look of [{}, { hairStyle: "long", hair: "blonde", glasses: true }, { plain: "grey" }, { hairStyle: "hijab", beard: true, tie: "red", pattern: "stripes" }]) {
		assert.equal(faultOf(look), null);
		const picture = readPng(drawSkin(look));
		assert.deepEqual([picture.width, picture.height, isSlim(picture)], [64, 64, false]);
		const { left, right } = faceOn(picture);
		assert.ok(left < right, JSON.stringify(look));
	}
	// The same words are the same picture, others are another.
	assert.deepEqual(drawSkin({ hair: "red" }), drawSkin({ hair: "red" }));
	assert.notDeepEqual(drawSkin({ hair: "red" }), drawSkin({ hair: "blue" }));
});

test("what is wrong with a look is said with what can be sent", () => {
	assert.match(faultOf({ shirt: "yelow" }), /^"shirt" is a color: #rrggbb, or black, .* Did you mean yellow\?$/);
	assert.match(faultOf({ hairstyle: "long" }), /^"look" has no "hairstyle"\./);
	assert.match(faultOf({ hairStyle: "lon" }), /^"hairStyle" is one of short, long, .* Did you mean long\?$/);
	assert.match(faultOf([1]), /^"look" says how somebody looks/);
	assert.match(faultOf({ beard: 1 }), /^"beard" is true or false\.$/);
	assert.throws(() => personOf(plain(32, 32)), /A skin is a PNG of 64 x 64 pixels, and this one has 32 x 32\./);
	assert.throws(() => personOf(new Uint8Array(50)), /this file can't be read as one/);
});

test("a drawn character has the joints and mouths of the free ones, so every move and face works on it", async () => {
	const made = personOf(drawSkin({ hair: "black" }));
	assert.deepEqual(namesOf(made), namesOf(await free("casual")));
	const { stands } = readOwnCharacter(made);
	for (const part of ["Head", "ArmR", "HandL", "ShinR"]) assert.ok(stands.has(part), part);
	// A skin as they were once, half as high.
	assert.deepEqual(namesOf(personOf(plain(64, 32))), namesOf(made));
});

test("each place stands on its ground with names to go to, and a closed one has walls", () => {
	for (const set of SET_NAMES) {
		const place = readPlace(setOf({ set }));
		assert.ok(Math.abs(place.floorAt(0, 0, 0)) < 0.1, `${set}: the floor in the middle`);
		if (set !== "stage" && set !== "studio") assert.ok(Object.keys(place.spots).length > 1, `${set}: ${Object.keys(place.spots)}`);
	}
	for (const sky of SKY_NAMES) assert.equal(faultOfSet({ set: "street", sky }), null);
	assert.notDeepEqual(setOf({ set: "street", sky: "night" }), setOf({ set: "street" }));
	assert.notDeepEqual(setOf({ set: "stage", color: "red" }), setOf({ set: "stage" }));
	assert.match(faultOfSet({ set: "moon" }), /^"set" is one of: yard \(/);
	assert.match(faultOfSet({ set: "room", sky: "night" }), /^There is no sky over "room"\./);
	assert.match(faultOfSet({ set: "street", sky: "dawn" }), /^"sky" is one of: day, sunset, night\.$/);
	assert.match(faultOfSet({ set: "yard", color: "red" }), /^"color" is for the set "stage"\.$/);
	assert.match(faultOfSet({ set: "stage", color: "gold-ish" }), /^"color" is one of: black/);
});

test("the editor knows the places there are", async () => {
	const source = await readFile(new URL("../../model/made.blood", import.meta.url), "utf8");
	const line = /priv const PLACES: [^=]+= (\[.+\])/.exec(source)[1];
	assert.deepEqual([...line.matchAll(/\("([a-z]+)", "/g)].map(([, name]) => name).sort(), [...SET_NAMES].sort());
});

/** The same character lying down in a file of half the size, as some programs write them. */
function turned(glb) {
	const json = jsonOf(glb);
	const half = Math.SQRT1_2;
	const wrap = (node) => (json.scenes[0].nodes = [json.nodes.push({ ...node, children: json.scenes[0].nodes }) - 1]);
	wrap({ name: "Rig", rotation: [-half, 0, 0, half], scale: [0.5, 0.5, 0.5], translation: [3, 0, 1] });
	wrap({ name: "Root", rotation: [half, 0, 0, half] });
	return glbOf(json, glb.subarray(glbJsonRange(glb).to + 8));
}

test("a face of stickers goes on any character, and its looks are found by their names", async () => {
	const streamer = await free("streamer");
	for (const [name, glb] of [["streamer", streamer], ["plain", await free("plain")], ["hijab", await free("hijab")], ["drawn", personOf(drawSkin())], ["turned", turned(streamer)]]) {
		const { glb: made, hid } = withStickers(glb, drawnFace());
		const { stickers, pupils, stands } = readOwnCharacter(made);
		assert.ok(stickers, `${name}: no stickers`);
		for (const look of ["wide", "happy", "angry", "closed"]) assert.ok(stickers.eyes[look], `${name}: no eye "${look}" among ${Object.keys(stickers.eyes)}`);
		assert.ok(stickers.extras.length && Object.keys(pupils ?? {}).length, name);
		assert.ok(stands.get("Mouth"), `${name}: a mouth`);
		// A bone of the old face stays, as the skin hangs on it, and a mouth there is never twice.
		assert.equal(namesOf(made).filter((part) => part === "Mouth").length, 1, name);
		if (name === "streamer") assert.ok(hid.length, "nothing of the old face went");
	}
	assert.throws(() => withStickers(streamer, drawnFace(), { head: "Kopf" }), /No part of this model is called Kopf\. Send "head"/);
	assert.throws(() => withStickers(streamer, drawnFace(), { hide: ["Hat"] }), /"hide": the head has no part "Hat"\. It has: /);
});

test("a pack of one's own is read with what it lacks, and each mistake in it is named", async (t) => {
	const folder = await tempRoot(t);
	const eye = { file: "eye.png", slot: "eye", look: "open", size: [0.8, 0.6] };
	const write = (said) => writeFile(`${folder}/pack.json`, typeof said === "string" ? said : JSON.stringify(said));
	await assert.rejects(readPack(folder), /^Error: This folder has no pack\.json\./);
	await write("{");
	await assert.rejects(readPack(folder), /pack\.json: it is no JSON/);
	await write({ stickers: [eye] });
	await assert.rejects(readPack(folder), /"eye\.png" is not in the folder/);
	await writeFile(`${folder}/eye.png`, plain(32, 24));
	const whole = await readPack(folder);
	assert.equal(whole.stickers.length, drawnFace().stickers.length, "its own eye in place of the drawn one");
	await write({ stickers: [eye], only: true });
	assert.equal((await readPack(folder)).stickers.length, 1);
	await write({ stickers: [{ ...eye, slot: "ear", sise: 1 }, { ...eye, size: [1] }] });
	await assert.rejects(readPack(folder), (error) => /stickers\[0\] has "sise"/.test(error.message) && error.message.includes(`"slot" is ${Object.keys(SLOTS).join(", ")}`) && /stickers\[1\]: "size" is \[width, height\]/.test(error.message));
	await write({ stickers: [{ ...eye, file: "../eye.png" }] });
	await assert.rejects(readPack(folder), /"file" is a PNG in the same folder/);
	await write({ stickers: [{ ...eye, style: "ann" }, { ...eye, style: "ben" }] });
	assert.ok((await readPack(folder, "ann")).stickers.length > 2);
	await assert.rejects(readPack(folder, "bem"), /has no style "bem"\. Did you mean ben\? It has: ann, ben\./);
	// What was no picture is said, and put on a head it is there.
	await writeFile(`${folder}/eye.png`, "a letter");
	await assert.rejects(readPack(folder, "ann"), /"eye\.png" can't be read/);
});

test("models are made in a thread, which says what is wrong", async () => {
	assert.equal(new TextDecoder().decode((await madeModel({ set: "yard", sky: "sunset" })).subarray(0, 4)), "glTF");
	await assert.rejects(madeModel({ look: { shirt: "yelow" } }), /"shirt" is a color/);
	await assert.rejects(madeModel({ face: "basic", style: "ann", of: await free("plain") }), /"basic" has one style only/);
});

test("an agent has a character drawn, a place built and a face put on, each kept once", { timeout: 60000, skip: REAL ? false : "needs the real module: set CORE_WASM" }, async (t) => {
	const [root, footage] = [`${await tempRoot(t)}/projects`, await tempRoot(t)];
	await writeFile(`${footage}/skin.png`, drawSkin({ shirt: "green" }));
	await writeFile(`${footage}/photo.png`, plain(40, 30));
	await mkdir(`${footage}/faces/ann`, { recursive: true });
	await writeFile(`${footage}/faces/ann/pack.json`, JSON.stringify({ stickers: [{ file: "star.png", slot: "extra", look: "star", size: [0.5, 0.5] }] }));
	await writeFile(`${footage}/faces/ann/star.png`, plain(16, 16));
	const rooms = makeRooms(root);
	const outside = new Outside({ root });
	const agents = new Agents({ rooms, outside, files: new Files({ root, outside, folders: [footage] }) });
	t.after(async () => {
		await agents.close();
		await rooms.close();
	});
	const all = async (...ops) => {
		const got = await agents.tool("do", { ops });
		assert.equal(got.ok, true, got.text);
		return got.results.map(({ got }) => got);
	};
	const why = async (op) => (await agents.tool("do", { ops: [op] })).text;
	const names = () => outside.kept("set", "media").files.map(({ name }) => name).sort();
	await all({ do: "new", name: "Set" }, { do: "media.add", path: "skin.png" }, { do: "media.add", path: "photo.png" });
	const [skin, photo] = ["skin.png", "photo.png"].map((name) => outside.kept("set", "media").files.find((file) => file.name === name).id);
	const look = { hair: "black", shirt: "red", glasses: true };
	const made = await all(
		{ do: "model.scene", start: 0, duration: 4, id: "yard" },
		{ do: "model.add", scene: "yard", look, name: "Ann", id: "ann" },
		{ do: "model.add", scene: "yard", look, id: "twin" },
		{ do: "model.add", scene: "yard", set: "street", sky: "night" },
		{ do: "model.add", skin, start: 5, duration: 2, id: "green" },
		{ do: "model.stickers", clip: "ann" },
		{ do: "model.face", clip: "ann", face: "angry", at: 1 },
		{ do: "model.face", clip: "ann", eyeR: "closed", at: 2, seconds: 0.5 },
	);
	assert.equal(made[5].clip, "ann");
	assert.ok(made[5].eyes.includes("closed") && made[5].mouths.length > 3 && made[5].extras.length, JSON.stringify(made[5]));
	assert.deepEqual(names(), ["Ann face.glb", "Ann.glb", "person.glb", "photo.png", "skin.png", "street.glb"]);
	// Stickers somebody drew, from a folder that is open, by its name too.
	const [own] = await all({ do: "model.stickers", clip: "green", pack: "ann" });
	assert.ok(own.extras.includes("star"), JSON.stringify(own));
	// What is wrong is said, and brings nothing.
	const before = names();
	assert.match(await why({ do: "model.add", look: { shirt: "yelow" } }), /"shirt" is a color: .*Did you mean yellow\?/);
	assert.match(await why({ do: "model.add", skin: photo }), /this one has 40 x 30/);
	assert.match(await why({ do: "model.add", skin: "gone" }), /"skin" is the id of a PNG of the project, and "gone" is none/);
	assert.match(await why({ do: "model.add", set: "room", sky: "night" }), /There is no sky over "room"/);
	assert.match(await why({ do: "model.stickers", clip: "ann", pack: "nobody" }), /"pack" is "basic", or a folder with your stickers and a pack\.json\./);
	assert.deepEqual(names(), before);
});

test("a small picture that holds far more than it says is none", () => {
	const good = Buffer.from(drawSkin({}));
	assert.equal(readPng(good).width, 64);
	const part = (type, body) => {
		const head = Buffer.alloc(8);
		head.writeUInt32BE(body.length);
		head.write(type, 4);
		return Buffer.concat([head, body, Buffer.alloc(4)]);
	};
	const swollen = Buffer.concat([good.subarray(0, 33), part("IDAT", deflateSync(Buffer.alloc(64 << 20))), part("IEND", Buffer.alloc(0))]);
	assert.ok(swollen.length < 100000);
	assert.equal(readPng(swollen), null);
});
