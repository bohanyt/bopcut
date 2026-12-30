// Lottie animations: what one is, told from its bytes, and bringing one into a project.
import assert from "node:assert/strict";
import { readFile, writeFile } from "node:fs/promises";
import { test } from "node:test";
import { DOT_LOTTIE, LOTTIE, zipped } from "../../check/lib/lottie.mjs";
import { lottieFacts } from "../../web/sources/lottie-facts.js";
import { Agents } from "../agents.js";
import { Files } from "../files.js";
import { Outside } from "../outside.js";
import { makeRooms, REAL, tempRoot } from "./setup.mjs";

const MOVE = { width: 200, height: 200, seconds: 1 };
const with_ = (more) => Buffer.from(JSON.stringify({ ...JSON.parse(LOTTIE), ...more }));

test("the size and the length of an animation, as text or in a zip", async () => {
	assert.deepEqual(await lottieFacts(Buffer.from(LOTTIE)), MOVE);
	assert.deepEqual(await lottieFacts(Buffer.from(`\uFEFF\n${LOTTIE}`)), MOVE, "with a mark of its letters before it");
	assert.deepEqual(await lottieFacts(DOT_LOTTIE), MOVE);
	assert.deepEqual(await lottieFacts(zipped([["animations/a.json", LOTTIE]])), MOVE, "the folder of the first version");
	assert.deepEqual(await lottieFacts(with_({ w: 99.6, op: 45 })), { width: 100, height: 200, seconds: 1.5 });
});

test("what is no animation is none, and nothing breaks", async () => {
	const none = {
		"nothing at all": Buffer.alloc(0), "a project": Buffer.from('{"scenes":[]}'), "a list": Buffer.from("[1]"), "a word": Buffer.from("null"), "half a text": Buffer.from(LOTTIE.slice(0, 200)),
		"a zip of other things": zipped([["a.txt", LOTTIE], ["notes/a.json", LOTTIE]]), "a zip that is cut off": DOT_LOTTIE.subarray(0, DOT_LOTTIE.length - 30),
		"the start of a zip": DOT_LOTTIE.subarray(0, 10), "no length": with_({ op: 0 }), "no pictures a second": with_({ fr: 0 }), "no width": with_({ w: 0 }), "no layers": with_({ layers: undefined }),
	};
	for (const [name, bytes] of Object.entries(none)) assert.equal(await lottieFacts(bytes), null, name);
	const torn = Buffer.from(DOT_LOTTIE);
	torn.fill(0xff, 200, 260);
	assert.equal(await lottieFacts(torn), null, "a zip with damage inside");
});

test("an agent brings one as .json or .lottie, and any other .json is refused", { timeout: 60000, skip: REAL ? false : "needs the real module: set CORE_WASM" }, async (t) => {
	const [root, footage] = [`${await tempRoot(t)}/projects`, await tempRoot(t)];
	for (const [name, bytes] of [["move.json", LOTTIE], ["spin.lottie", DOT_LOTTIE], ["settings.json", '{"a":1}'], ["broken.lottie", "nothing"]]) await writeFile(`${footage}/${name}`, bytes);
	const rooms = makeRooms(root);
	const outside = new Outside({ root });
	const agents = new Agents({ rooms, outside, files: new Files({ root, outside, folders: [footage] }) });
	t.after(async () => {
		await agents.close();
		await rooms.close();
	});
	const ask = async (op) => (await agents.tool("do", { ops: [op] })).results.at(-1);
	await ask({ do: "new", name: "Film" });
	for (const [path, name] of [["move.json", "move.lottie"], ["spin.lottie", "spin.lottie"]]) {
		const added = await ask({ do: "media.add", path });
		assert.equal(added.ok, true, added.why);
		assert.deepEqual([added.got.name, added.got.kind, added.got.width, added.got.height], [name, "image", 200, 200]);
		const placed = await ask({ do: "place", media: added.got.media, at: 0, duration: 3 });
		assert.equal(placed.ok, true, placed.why);
	}
	const [first] = outside.kept("film", "media").files;
	assert.equal(await readFile(first.path, "utf8"), LOTTIE);
	assert.equal((await ask({ do: "media.add", path: "settings.json" })).ok, false);
	assert.match((await ask({ do: "media.add", path: "broken.lottie" })).why, /is no Lottie animation that can be read/);
});
