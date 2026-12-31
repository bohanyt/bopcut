// The small picture of a project (picture.js, projects-http.js):
//   CORE_WASM=path/to/core-check.wasm node --test blood/server/tests/picture.test.mjs
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { mkdir, readdir, readFile, stat, utimes, writeFile } from "node:fs/promises";
import { request } from "node:http";
import { test } from "node:test";
import { Agents } from "../agents.js";
import { named, packed } from "../bundle.js";
import { Files } from "../files.js";
import { serve } from "../http.js";
import { Outside } from "../outside.js";
import { keepPicture, LARGEST_PICTURE, pictureIn, pictureOf } from "../picture.js";
import { projectsHandler } from "../projects-http.js";
import { smallJpg, smallPng, smallWebp } from "./pictures.mjs";
import { makeHost, makeRooms, REAL, tempRoot } from "./setup.mjs";

const TIME = { timeout: 120000, skip: REAL ? false : "needs the real module: set CORE_WASM" };

test("a picture is known by its bytes, and one that is cut off or made up is none", () => {
	assert.deepEqual(pictureOf(smallWebp(320, 180)), { ending: "webp", width: 320, height: 180 });
	assert.deepEqual(pictureOf(smallWebp(180, 320, { lossless: false })), { ending: "webp", width: 180, height: 320 });
	assert.deepEqual(pictureOf(smallPng(90, 160)), { ending: "png", width: 90, height: 160 });
	assert.deepEqual(pictureOf(smallJpg(200, 200)), { ending: "jpg", width: 200, height: 200 });
	for (const whole of [smallWebp(320, 180), smallPng(90, 160), smallJpg(200, 200)]) {
		assert.equal(pictureOf(new Uint8Array(whole)).width, pictureOf(whole).width, "bytes that are no Buffer");
		for (let length = 0; length < whole.length; length++) assert.equal(pictureOf(whole.subarray(0, length)), null, `cut off at ${length}`);
	}
	for (const none of ["", "no picture ".repeat(20), "<svg xmlns='http://www.w3.org/2000/svg' width='10' height='10'></svg>", `RIFF${"x".repeat(60)}`]) assert.equal(pictureOf(Buffer.from(none)), null);
	assert.equal(pictureOf(smallPng(5000, 10)), null, "a side that is too long");
	assert.equal(pictureOf(smallPng(0, 10)), null, "no width");
	assert.equal(pictureOf(Buffer.concat([smallPng(9, 9), Buffer.alloc(LARGEST_PICTURE)])), null, "too large");
});

test("a project has one picture, and none is kept where no project is", async (t) => {
	const folder = await tempRoot(t);
	assert.equal(await pictureIn(folder), null);
	await keepPicture(folder, smallWebp(320, 180), 0);
	assert.deepEqual(await pictureIn(folder), { name: "picture-0.webp", step: 0 });
	await keepPicture(folder, smallPng(32, 18), 12);
	await keepPicture(folder, smallPng(32, 19), 12);
	assert.deepEqual(await readdir(folder), ["picture-12.png"]);
	assert.equal(pictureOf(await readFile(`${folder}/picture-12.png`)).height, 19);
	assert.deepEqual(await keepPicture(folder, smallWebp(320, 180), 11), { step: 12, stays: true }, "a slow page does not bring an earlier one back");
	await Promise.all([3, 14, 13, 9].map((step) => keepPicture(folder, smallPng(32, 19), step)));
	assert.equal((await pictureIn(folder)).step, 14, "whichever comes last");
	await keepPicture(folder, smallPng(32, 19), 15);
	assert.deepEqual(await readdir(folder), ["picture-15.png"]);
	await assert.rejects(keepPicture(folder, Buffer.from("none".repeat(20)), 13), (error) => error.name === "Refusal" && error.status === 415);
	await assert.rejects(keepPicture(`${folder}/gone`, smallPng(32, 18), 1), (error) => error.kind === "gone");
	assert.deepEqual(await readdir(folder), ["picture-15.png"]);
});

test("the list says which projects show a 3D scene, also one inside another scene", async (t) => {
	const root = await tempRoot(t);
	const scene = (id, inside, more = {}) => ({ id, tracks: { main: { elements: inside.map((sceneId) => ({ type: "compound", sceneId })) }, overlay: [], audio: [] }, ...more });
	const room = scene("room", [], { space: "3d" });
	const all = {
		flat: [scene("m", [], { isMain: true })],
		direct: [scene("m", ["room"], { isMain: true }), room],
		inside: [room, scene("part", ["part", "room"]), scene("m", ["part"], { isMain: true })],
		unused: [scene("m", ["part"], { isMain: true }), scene("part", ["m"]), room],
	};
	for (const [id, scenes] of Object.entries(all)) {
		await mkdir(`${root}/${id}`);
		await writeFile(`${root}/${id}/project.json`, JSON.stringify({ metadata: { name: id }, scenes }));
	}
	const list = await named(root, Object.keys(all));
	assert.deepEqual(list.filter(({ deep }) => deep).map(({ id }) => id).sort(), ["direct", "inside"]);
});

test("the page sends the picture of a project, and the list has it", TIME, async (t) => {
	const root = await tempRoot(t);
	const rooms = makeRooms(root);
	const outside = new Outside({ root });
	const files = new Files({ root, outside, folders: [] });
	const agents = new Agents({ rooms, makeHost, idleAfter: 0, outside, files });
	const web = await serve(rooms, { also: [projectsHandler(agents)] });
	t.after(async () => {
		await agents.close();
		await web.close();
		await rooms.close();
	});
	await agents.tool("do", { ops: [{ do: "new", name: "Trip" }] });
	const [id] = await rooms.list();
	const { origin } = new URL(web.at);
	const at = `${web.at}/projects/${id}/picture`;
	const send = async (body, { step = 3, headers = { origin }, to = at } = {}) => {
		const got = await fetch(`${to}?step=${step}`, { method: "PUT", headers, body });
		return [got.status, await got.json()];
	};
	const listed = async () => (await (await fetch(`${web.at}/projects?names=1`)).json()).projects.find((one) => one.id === id);
	const about = async () => (await fetch(`${at}?about=1`)).json();

	const before = await listed();
	assert.equal("picture" in before, false);
	assert.deepEqual(await about(), { ok: true, step: null });
	assert.equal((await fetch(at)).status, 404);

	const last = (await (await rooms.open(id)).load()).head.last;
	assert.deepEqual(await send(smallWebp(320, 180), { step: 0 }), [200, { ok: true, step: 0, ending: "webp", width: 320, height: 180 }]);
	assert.deepEqual(await listed(), { ...before, picture: 0 }, "nothing else of the project changed");
	assert.equal((await (await rooms.open(id)).load()).head.last, last, "it is no step");
	await send(smallPng(18, 32));
	assert.deepEqual(await about(), { ok: true, step: 3 });
	const got = await fetch(at);
	assert.deepEqual([got.status, got.headers.get("content-type"), got.headers.get("x-content-type-options")], [200, "image/png", "nosniff"]);
	assert.deepEqual(Buffer.from(await got.arrayBuffer()), smallPng(18, 32));

	const refused = async (wanted, ...how) => assert.equal((await send(...how))[0], wanted);
	await refused(403, smallPng(9, 9), { headers: {} });
	await refused(403, smallPng(9, 9), { headers: { origin: "https://elsewhere.test" } });
	for (const step of ["", "-1", "1.5", "..%2F..%2Fx", "1e3", "9".repeat(16)]) await refused(400, smallPng(9, 9), { step });
	await refused(413, Buffer.alloc(LARGEST_PICTURE + 1));
	await refused(415, Buffer.from("<svg xmlns='http://www.w3.org/2000/svg'></svg>".repeat(3)));
	await refused(415, Buffer.alloc(0));
	await refused(404, smallPng(9, 9), { to: `${web.at}/projects/no-such/picture` });
	await refused(404, smallPng(9, 9), { to: `${web.at}/projects/${id}/picture/more` });
	// As it stands, without a program that makes the way shorter first.
	for (const way of [`/projects/..%2F${id}/picture`, `/projects/%2e%2e/picture`, `/projects/.%2F${id}/picture`]) {
		const status = await new Promise((done, fail) => {
			const { hostname, port } = new URL(web.at);
			request({ hostname, port, path: `${way}?step=1`, method: "PUT", headers: { origin } }, (answer) => (answer.resume(), done(answer.statusCode))).on("error", fail).end(smallPng(9, 9));
		});
		assert.equal(status, 404, way);
	}
	const wrong = await fetch(at, { method: "DELETE", headers: { origin } });
	assert.deepEqual([wrong.status, wrong.headers.get("allow")], [405, "GET, PUT"]);
	assert.deepEqual((await readdir(`${root}/${id}`)).filter((name) => name.startsWith("picture")), ["picture-3.png"], "what was refused leaves nothing");

	// It is not in the file of the project.
	const { text } = await (await rooms.open(id)).load();
	let whole = Buffer.alloc(0);
	for await (const part of (await packed(id, text, { outside, files })).stream()) whole = Buffer.concat([whole, part]);
	assert.equal(whole.includes("picture-3"), false);

	// The time in the list is that of the project.
	const then = new Date("2025-03-04T05:06:07.000Z");
	await agents.close();
	await rooms.close();
	for (const name of ["project.json", "steps.log"]) if (existsSync(`${root}/${id}/${name}`)) await utimes(`${root}/${id}/${name}`, then, then);
	await writeFile(`${root}/${id}/picture-4.png`, smallPng(18, 32));
	assert.ok((await stat(`${root}/${id}/picture-4.png`)).mtimeMs > then.getTime());
	const again = await listed();
	assert.deepEqual([again.changed, again.picture], [then.toISOString(), 4]);

	assert.equal((await fetch(`${web.at}/projects/${id}`, { method: "DELETE", headers: { origin } })).status, 200);
	assert.deepEqual((await readdir(root)).filter((name) => !name.startsWith(".")), []);
});

test("the list gives a project another name, a second one like it, and puts it away", TIME, async (t) => {
	const root = await tempRoot(t);
	const rooms = makeRooms(root);
	const outside = new Outside({ root });
	const files = new Files({ root, outside, folders: [] });
	const agents = new Agents({ rooms, makeHost, idleAfter: 0, outside, files });
	const web = await serve(rooms, { also: [projectsHandler(agents)] });
	t.after(async () => {
		await agents.close();
		await web.close();
		await rooms.close();
	});
	const id = await agents.begin({ name: "Trip", shape: "tall", mode: "editing" });
	const { origin } = new URL(web.at);
	const send = async (body, to = id, headers = { origin }) => {
		const got = await fetch(`${web.at}/projects/${to}`, { method: "POST", headers, body: JSON.stringify(body) });
		return [got.status, await got.json()];
	};
	const listed = async () => Object.fromEntries((await (await fetch(`${web.at}/projects?names=1`)).json()).projects.map((one) => [one.id, one]));
	const first = (await listed())[id];
	assert.deepEqual([first.name, first.mode, first.width, first.height], ["Trip", "editing", 1080, 1920]);
	assert.ok(Date.parse(first.made) > 0);

	for (const body of [{ name: "Tour" }, { copy: true }, { archived: true }]) assert.equal((await send(body, id, {}))[0], 403, "only the person");
	for (const name of ["", "  ", 5, "x".repeat(201)]) assert.equal((await send({ name }))[0], 400);
	assert.deepEqual(await send({ name: " Tour " }), [200, { ok: true }]);
	assert.equal((await listed())[id].name, "Tour", "at once");
	assert.equal(JSON.parse(Buffer.from((await (await rooms.open(id)).load()).text)).metadata.name, "Tour");

	await keepPicture(`${root}/${id}`, smallWebp(180, 320), 7);
	const [status, made] = await send({ copy: true });
	assert.equal(status, 200);
	const [, again] = await send({ copy: true }, made.id);
	const all = await listed();
	assert.deepEqual([all[made.id].name, all[again.id].name], ["(1) Tour", "(2) Tour"]);
	assert.deepEqual([all[made.id].mode, all[made.id].picture, new Set([id, made.id, again.id]).size], ["editing", 0, 3]);
	assert.equal(JSON.parse(Buffer.from((await (await rooms.open(id)).load()).text)).metadata.name, "Tour", "the first one stays as it is");

	await send({ archived: true });
	assert.equal((await listed())[id].archived, true);
	await send({ archived: false });
	assert.equal("archived" in (await listed())[id], false);
	assert.equal((await send({ archived: true }, "no-such"))[0], 404);
});
