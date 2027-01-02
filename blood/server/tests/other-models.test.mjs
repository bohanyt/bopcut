// A 3D model of another program that is brought into a project. Needs three.js beside web/space (npm install there).
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { readFile, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { test } from "node:test";
import { bricks } from "../../check/space/made-up.mjs";
import { Agents } from "../agents.js";
import { Files } from "../files.js";
import { modelOf } from "../model-file.js";
import { otherModel } from "../other-models.js";
import { Outside } from "../outside.js";
import { makeRooms, REAL, tempRoot } from "./setup.mjs";

const why = REAL ? (process.env.THREE ? false : "needs three.js: set THREE=1 where it is installed") : "needs the real module: set CORE_WASM";

test("models of other programs become a .glb", { timeout: 60000, skip: why }, async (t) => {
	const folder = await tempRoot(t);
	for (const [name, bytes] of Object.entries(bricks())) {
		await writeFile(`${folder}/${name}`, bytes);
		if (/\.dae$/.test(name)) {
			await assert.rejects(otherModel(`${folder}/${name}`), /only a page reads this kind/);
			continue;
		}
		const { glb, pictures } = await otherModel(`${folder}/${name}`);
		assert.equal(Buffer.from(glb).toString("latin1", 0, 4), "glTF", name);
		assert.equal(pictures, 0, name);
		await writeFile(`${folder}/made.glb`, glb);
		const { animations } = modelOf(`${folder}/made.glb`);
		assert.equal(animations.length, /\.fbx$/.test(name) ? 1 : 0, name);
	}
	await writeFile(`${folder}/letter.obj`, "a letter");
	await assert.rejects(otherModel(`${folder}/letter.obj`), /"letter\.obj": it is no 3D model/);
	await assert.rejects(otherModel(`${folder}/nothing.obj`), /may have been moved/);
});

test("one of them comes into a project once, as a .glb of its own", { timeout: 60000, skip: why }, async (t) => {
	const [root, footage] = [`${await tempRoot(t)}/projects`, await tempRoot(t)];
	const [name, bytes] = Object.entries(bricks()).find(([one]) => /\.fbx$/.test(one));
	await writeFile(`${footage}/${name}`, bytes);
	const rooms = makeRooms(root);
	const outside = new Outside({ root });
	const agents = new Agents({ rooms, outside, files: new Files({ root, outside, folders: [footage] }) });
	t.after(async () => {
		await agents.close();
		await rooms.close();
	});
	const ask = async (op) => (await agents.tool("do", { ops: [op] })).results.at(-1);
	await agents.tool("do", { ops: [{ do: "new", name: "Set" }] });
	assert.ok((await ask({ do: "media.list", folders: true })).text.includes(name));
	const first = await ask({ do: "media.add", path: name });
	assert.deepEqual([first.ok, first.got?.kind, first.got?.name], [true, "model", name.replace(/\.fbx$/, ".glb")], first.why);
	assert.equal((await readFile(outside.kept("set", "media").files[0].path, "latin1")).slice(0, 4), "glTF");
	assert.equal((await ask({ do: "media.add", path: name })).got.media, first.got.media);
	assert.equal((await ask({ do: "model.add", media: first.got.media, start: 0, duration: 3 })).ok, true);
});

test("no address in a model is ever asked, however it is written there", { timeout: 60000, skip: existsSync(new URL("../../web/space/node_modules/three", import.meta.url)) || process.env.THREE ? false : "needs three.js beside web/space" }, async (t) => {
	const root = await tempRoot(t);
	const asked = [];
	const site = createServer((request, response) => {
		asked.push(request.url);
		response.end(Buffer.alloc(36));
	});
	await new Promise((done) => site.listen(0, "127.0.0.1", done));
	t.after(() => site.close());
	const at = `http://127.0.0.1:${site.address().port}/part.bin`;
	const model = (uri) => ({
		asset: { version: "2.0" }, scene: 0, scenes: [{ nodes: [0] }], nodes: [{ mesh: 0 }], meshes: [{ primitives: [{ attributes: { POSITION: 0 } }] }],
		accessors: [{ bufferView: 0, componentType: 5126, count: 3, type: "VEC3", min: [0, 0, 0], max: [0, 0, 0] }], bufferViews: [{ buffer: 0, byteLength: 36 }], buffers: [{ byteLength: 36, uri }],
	});
	for (const [i, uri] of [at, [at], [[at]], { href: at }, 7].entries()) {
		await writeFile(`${root}/${i}.gltf`, JSON.stringify(model(uri)));
		await assert.rejects(otherModel(`${root}/${i}.gltf`), /parts of it are in other files/, JSON.stringify(uri));
	}
	await writeFile(`${root}/whole.gltf`, JSON.stringify(model(`data:application/octet-stream;base64,${Buffer.alloc(36).toString("base64")}`)));
	assert.ok((await otherModel(`${root}/whole.gltf`)).glb.length > 100);
	assert.deepEqual(asked, []);
});
