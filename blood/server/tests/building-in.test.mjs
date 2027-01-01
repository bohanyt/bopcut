// A building saved in Minecraft that is brought into a project.
import assert from "node:assert/strict";
import { readdir, readFile, rm, writeFile } from "node:fs/promises";
import { test } from "node:test";
import { Agents } from "../agents.js";
import { Files } from "../files.js";
import { Outside } from "../outside.js";
import { MADE_GAME, madeHouse, madeJar } from "./made-blocks.mjs";
import { makeRooms, REAL, tempRoot } from "./setup.mjs";

test("a building comes in as a model, all of it or one area, and what is in it is told each time", { timeout: 60000, skip: REAL ? false : "needs the real module: set CORE_WASM" }, async (t) => {
	const [root, footage] = [`${await tempRoot(t)}/projects`, await tempRoot(t)];
	const before = process.env.BLOOD_MINECRAFT;
	process.env.BLOOD_MINECRAFT = `${footage}/made.jar`;
	await writeFile(`${footage}/made.jar`, madeJar(MADE_GAME, 1_100_000));
	await writeFile(`${footage}/house.schem`, madeHouse());
	await writeFile(`${footage}/letter.nbt`, "a letter");
	const rooms = makeRooms(root);
	const outside = new Outside({ root });
	const agents = new Agents({ rooms, outside, files: new Files({ root, outside, folders: [footage] }) });
	t.after(async () => {
		await agents.close();
		await rooms.close();
		if (before === undefined) delete process.env.BLOOD_MINECRAFT;
		else process.env.BLOOD_MINECRAFT = before;
	});
	const ask = async (op) => (await agents.tool("do", { ops: [op] })).results.at(-1);
	await agents.tool("do", { ops: [{ do: "new", name: "Set" }] });
	assert.match((await ask({ do: "media.list", folders: true })).text, /house\.schem/);
	const all = await ask({ do: "media.add", path: "house.schem" });
	assert.equal(all.ok, true, all.why);
	assert.deepEqual([all.got.name, all.got.kind], ["house.glb", "model"]);
	assert.match(all.text, /^\d+x\d+x\d+ blocks, \d+ set, looks of Minecraft made\n/);
	assert.match(all.text, /^area "inside": a room: .*; spots: .*chest/m);
	assert.match(all.text, /"area":"front"/);
	const [file] = outside.kept("set", "media").files;
	assert.equal(await readFile(file.path, "latin1").then((text) => text.slice(0, 4)), "glTF");
	// Its room is another file; the same thing asked again is not, and is told again.
	const room = await ask({ do: "media.add", path: "house.schem", area: "inside" });
	assert.deepEqual([room.got.name, room.got.kind], ["house inside.glb", "model"], room.why);
	assert.match(room.text, /the model is "inside" of it/);
	const again = await ask({ do: "media.add", path: "house.schem" });
	assert.deepEqual([again.got.media, again.text], [all.got.media, all.text]);
	assert.match((await ask({ do: "media.add", path: "house.schem", area: "attic" })).why, /has no area "attic"/);
	assert.match((await ask({ do: "media.add", path: "letter.nbt" })).why, /no building from Minecraft/);
	assert.match((await ask({ do: "media.found", media: all.got.media, path: "house.schem" })).why, /media\.add does that/);
	// One a page sends: only its model stays with the project.
	const part = await agents.files.place("set");
	await writeFile(part, madeHouse());
	const sent = await agents.received("set", part, "my house.schem");
	assert.deepEqual([sent.ok, sent.got?.media], [true, all.got.media], sent.why);
	assert.deepEqual((await readdir(`${root}/set/media`)).sort(), ["house inside.glb", "house.glb"]);
	// Its model is gone. A file that is no building says so, and there is nothing to choose from.
	await rm(file.path);
	const bad = await agents.files.place("set");
	await writeFile(bad, "a letter");
	const no = await agents.receivedFor("set", bad, "letter.nbt", {}, { media: all.got.media });
	assert.deepEqual([no.ok, no.may], [false, undefined]);
	assert.match(no.why, /no building from Minecraft/);
	assert.deepEqual(await readdir(`${root}/set/media`), ["house inside.glb"]);
	// The page sends what it was made from: it is made again, and nobody is asked.
	const back = await agents.files.place("set");
	await writeFile(back, madeHouse());
	const found = await agents.receivedFor("set", back, "my house.schem", {}, { media: all.got.media });
	assert.equal(found.ok, true, found.why);
	assert.deepEqual((await readdir(`${root}/set/media`)).sort(), ["house inside.glb", "my house.glb"]);
	assert.equal((await ask({ do: "model.add", media: all.got.media, start: 0, duration: 3 })).ok, true);
});
