// What only a Windows shows of bringing projects here from the editor before this one, in the packed editor:
//   node check/app/older-windows.mjs PROGRAM WORK PRESENT
// PROGRAM is the packed folder, WORK an empty one on an NTFS disk, PRESENT the unpacked program of that other editor. It
// needs the rights to make a disk: one in a file is pulled out while a project is copied from it.
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { randomFillSync } from "node:crypto";
import { closeSync, cpSync, existsSync, mkdirSync, openSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync, writeSync } from "node:fs";
import { createServer } from "node:net";
import { join, resolve } from "node:path";
import { everything, presentIn } from "../../server/tests/older-kit.mjs";

const [, , program, place, present] = process.argv;
const slashes = (path) => path.replaceAll("\\", "/");
const work = slashes(resolve(place));
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
mkdirSync(work, { recursive: true });

/** Starts the packed editor for a person whose own folder is `home`, with its projects in `data`, and answers what asks it. */
async function begin(home, data) {
	mkdirSync(home, { recursive: true });
	const { BOPENCUT_DATA: _, BOPCUT_DIR: __, ...rest } = process.env;
	const env = { ...rest, USERPROFILE: home.replaceAll("/", "\\"), BOPCUT_NEXT_DATA: data, BROWSER: "none" };
	const [node, starter] = [join(program, "app", "node.exe"), join(program, "app", "start.js")];
	const editor = spawn(node, [starter, "--here"], { env, stdio: ["ignore", "pipe", "inherit"] });
	const at = await new Promise((done, fail) => {
		let said = "";
		editor.stdout.on("data", (part) => {
			said += part;
			const found = /The editor is at (http:\/\/[\d.:]+)\//.exec(said);
			if (found) done(found[1]);
		});
		editor.on("exit", () => fail(Error(`it ended: ${said}`)));
	});
	const ask = async (path, message) => (await fetch(`${at}${path}`, message && { method: "POST", headers: { origin: at }, body: JSON.stringify(message) })).json();
	return {
		at,
		data,
		ask,
		async do(op, project) {
			const answer = await (await fetch(`${at}/agent/do`, { method: "POST", body: JSON.stringify({ ops: [op], ...(project && { project }) }) })).json();
			return answer.text ?? answer.why ?? JSON.stringify(answer);
		},
		async end() {
			const ended = new Promise((done) => editor.once("exit", done));
			execFileSync(node, [starter, "--stop"], { env, stdio: "ignore" });
			await Promise.race([ended, sleep(15000).then(() => editor.kill())]);
		},
	};
}
const check = async (what, does) => {
	const began = performance.now();
	const more = await does();
	console.log(`ok    ${what}${more ? `  (${more})` : ""}  ${((performance.now() - began) / 1000).toFixed(1)} s`);
};
const named = (name) => (project) => (project.metadata.name = name);
/** What the first page hears: at once, and when the looking is over. */
async function found({ ask }) {
	const began = performance.now();
	const first = await ask("/older");
	const ms = Math.round(performance.now() - began);
	const last = first.seeking ? await ask("/older?waits=1") : first;
	return { first, last, ms, all: Math.round(performance.now() - began) };
}
const disk = (path) => statSync(path, { bigint: true }).dev;
/** Every film of the bin, as its page reads it: how many bytes each has. */
async function plays({ at, ask }, id) {
	const { files } = await ask(`/media/${id}`);
	assert.ok(files.length > 0);
	return Promise.all(files.map(async (file) => {
		const answer = await fetch(`${at}/media/${id}/${file.id}`, { headers: { range: "bytes=0-3" } });
		await answer.arrayBuffer();
		return answer.status;
	}));
}

const clone = `${work}/Café Räume/東京 film/my editor`;
await check("a clone in the person's own folder is found, with a space and letters of other scripts in its path", async () => {
	mkdirSync(`${clone}/apps/web`, { recursive: true });
	const { data, id, file } = await presentIn(`${clone}/workspace`, named("Ngobrol sama Zoë 東京"));
	const before = await everything(data, true);
	const editor = await begin(`${work}/Café Räume`, `${work}/new one`);
	try {
		const { first, last, ms, all } = await found(editor);
		assert.equal(first.seeking, true);
		assert.ok(ms < 3000, `the first answer took ${ms} ms`);
		assert.deepEqual(last.folders, [{ path: data, chosen: clone, projects: 1 }]);
		assert.equal(last.projects[0].name, "Ngobrol sama Zoë 東京");
		const { ok, id: here, made, why } = await editor.ask("/older", { take: last.projects[0].folder });
		assert.deepEqual([ok, made, here], [true, "new", id], why);
		assert.ok((await plays(editor, id)).every((status) => status === 206));
		const own = `${editor.data}/projects/${id}/media`;
		const films = readdirSync(own);
		assert.equal(films.length, 1);
		const [mine, theirs] = [`${own}/${films[0]}`, `${data}/projects/${id}/media/${file}.mp4`].map((path) => statSync(path, { bigint: true }));
		assert.deepEqual([mine.nlink, mine.ino], [2n, theirs.ino], "on one disk a film is one file with two names");
		assert.deepEqual(await editor.ask(`/elsewhere?project=${id}`), { ok: true, files: 0, bytes: 0 });
		assert.deepEqual(await everything(data, true), before, "their folder is as it was");
		return `first answer after ${ms} ms, found after ${all} ms`;
	} finally {
		await editor.end();
	}
});

const top = `${work.slice(0, 2)}/bopcut of mine`;
await check("one at the top of a disk is found too", async () => {
	assert.ok(!existsSync(top));
	try {
		mkdirSync(`${top}/apps/web`, { recursive: true });
		await presentIn(`${top}/workspace`, named("At the top"));
		const editor = await begin(`${work}/nobody`, `${work}/new two`);
		try {
			const { last, all } = await found(editor);
			assert.deepEqual(last.projects.map(({ name }) => name), ["At the top"]);
			assert.equal(last.folders[0].path, `${top}/workspace`);
			return `after ${all} ms`;
		} finally {
			await editor.end();
		}
	} finally {
		rmSync(top, { recursive: true, force: true });
	}
});

// A disk in a file, that goes and comes back as one on a cable does.
const image = `${work.replaceAll("/", "\\")}\\second.vhd`;
function diskpart(...lines) {
	writeFileSync(`${work}/diskpart.txt`, lines.join("\r\n"), "ascii");
	return execFileSync("diskpart", ["/s", `${work}/diskpart.txt`], { encoding: "utf8" });
}
const second = "S:";
diskpart(`create vdisk file="${image}" maximum=3500 type=expandable`, `select vdisk file="${image}"`, "attach vdisk", "create partition primary", "format fs=ntfs quick", "assign letter=S");
/** A hand on the cable: it takes a second to be there, and none to pull. Answers what pulls. */
async function hand() {
	const one = spawn("diskpart");
	let said = "";
	one.stdout.on("data", (part) => (said += part));
	one.stdin.write(`select vdisk file="${image}"\r\n`);
	while (!/successfully selected/i.test(said)) await sleep(50);
	return () => new Promise((done) => {
		one.on("exit", () => done(said));
		one.stdin.end("detach vdisk\r\nexit\r\n");
	});
}
const pull = async () => (await hand())();
async function plug() {
	const said = diskpart(`select vdisk file="${image}"`, "attach vdisk");
	for (let n = 0; n < 40 && !existsSync(`${second}/`); n += 1) await sleep(250);
	if (!existsSync(`${second}/`)) diskpart(`select vdisk file="${image}"`, "select partition 1", "assign letter=S");
	assert.ok(existsSync(`${second}/`), `the disk did not come back: ${said}`);
}

const many = 6;
const size = 300 * 1048576;
const there = `${second}/Klip saya/workspace`;
const { id } = await presentIn(there, named("From another disk"));
const media = `${there}/projects/${id}/media`;
{
	const block = Buffer.alloc(4 << 20);
	const [about] = readdirSync(`${media}/_metadata`);
	const facts = JSON.parse(readFileSync(`${media}/_metadata/${about}`, "utf8"));
	for (let n = 1; n < many; n += 1) {
		const one = `film-${n}`;
		const film = openSync(`${media}/${one}.mp4`, "w");
		for (let at = 0; at < size; at += block.length) writeSync(film, randomFillSync(block));
		closeSync(film);
		writeFileSync(`${media}/_metadata/${one}.json`, JSON.stringify({ ...facts, id: one, fileName: `${one}.mp4`, diskFile: `${one}.mp4`, name: `${one}.mp4`, size }));
	}
}
/** Their folder without reading every film again: names, sizes and times. */
const standing = () => readdirSync(there, { recursive: true }).sort().map((name) => {
	const { size: bytes, mtimeMs } = statSync(`${there}/${name}`);
	return `${name} ${bytes} ${mtimeMs}`;
});
const beforeCopy = standing();

// The older editor itself, out of a clone that lies where nobody looks.
const far = `${second}/a/b/c/d/clone`;
const running = await (async () => {
	const server = readdirSync(present, { recursive: true }).map((name) => slashes(`${present}/${name}`)).find((name) => name.endsWith("apps/web/server.js"));
	assert.ok(server, "the program of the older editor has no server");
	mkdirSync(`${far}/apps/web`, { recursive: true });
	cpSync(there, `${far}/workspace`, { recursive: true, filter: (from) => !/film-\d\.mp4$/.test(from) });
	// Three ports below may be taken, as it is when somebody works with it.
	const busy = createServer().listen(3000, "127.0.0.1");
	const folder = `${far}/workspace`.replaceAll("/", "\\");
	const one = spawn(process.execPath, [server], { cwd: resolve(server, ".."), env: { ...process.env, PORT: "3001", HOSTNAME: "127.0.0.1", BOPENCUT_DATA: folder, AGENT_WORKSPACE: folder }, stdio: ["ignore", "pipe", "pipe"] });
	let said = "";
	for (const line of [one.stdout, one.stderr]) line.on("data", (part) => (said += part));
	const of = (path) => fetch(`http://127.0.0.1:3001${path}`, { signal: AbortSignal.timeout(20000) }).then(async (answer) => `${answer.status} ${(await answer.text()).slice(0, 300)}`, (error) => `${error.cause?.code ?? error.name}`);
	let health = "";
	for (let n = 0; n < 120 && !health.startsWith("200"); n += 1) {
		await sleep(500);
		health = await of("/api/health");
	}
	const first = performance.now();
	const packs = await of("/api/agent/cli/packs");
	console.log(`the older editor runs: ${health}, and its first answer about its packs took ${Math.round(performance.now() - first)} ms: ${packs}`);
	assert.match(health, /^200/, said);
	return { async end() { const ended = new Promise((done) => one.once("exit", done)); one.kill(); busy.close(); await ended; } };
})();
await check("the older editor that runs out of a clone names its folder itself", async () => {
	await sleep(2000);
	const before = JSON.stringify(readdirSync(far, { recursive: true }).sort());
	const editor = await begin(`${work}/nobody`, `${work}/new three`);
	try {
		const { first, last, ms, all } = await found(editor);
		assert.equal(first.seeking, true);
		assert.ok(last.folders.some(({ path }) => path.toLowerCase() === `${far}/workspace`.toLowerCase()), JSON.stringify(last.folders));
		assert.equal(JSON.stringify(readdirSync(far, { recursive: true }).sort()), before, "it was made to write nothing");
		return `first answer after ${ms} ms, found after ${all} ms`;
	} finally {
		await editor.end();
		await running.end();
	}
});

const editor = await begin(`${work}/nobody`, `${work}/new four`);
try {
	const own = `${editor.data}/projects/${id}/media`;
	await check("a project on another disk comes at once, and its files are played there", async () => {
		assert.notEqual(disk(`${second}/`), disk(work));
		const chosen = await editor.ask("/older", { open: there.replaceAll("/", "\\") });
		assert.ok(chosen.projects?.some(({ name }) => name === "From another disk"), JSON.stringify(chosen));
		const taken = await editor.ask("/older", { take: `${there}/projects/${id}` });
		assert.deepEqual([taken.ok, taken.made], [true, "new"], JSON.stringify(taken));
		assert.ok((await plays(editor, id)).every((status) => status === 206));
		const { files, bytes, came } = (await editor.ask("/elsewhere")).projects[id];
		assert.deepEqual([files, came], [many, true]);
		assert.ok(bytes > (many - 1) * size);
		return `${Math.round(bytes / 1e6)} MB stay there`;
	});
	await check("the disk is pulled while they are copied: what is here stays, and the editor says what is missing", async () => {
		const pulls = await hand();
		const began = await editor.ask("/elsewhere", { copy: id });
		assert.ok(began.copying, JSON.stringify(began));
		const said = await pulls();
		const last = JSON.parse((await (await fetch(`${editor.at}/elsewhere?follow=${id}`)).text()).trim().split("\n").at(-1));
		assert.ok(!existsSync(`${second}/`), said);
		assert.match(last.why ?? "", /can't be read now\. Is its disk connected\?/, `${JSON.stringify(last)} ${said}`);
		const clock = performance.now();
		assert.match(await editor.do({ do: "media.list" }, id), /MISSING/);
		assert.equal((await fetch(`${editor.at}/`)).status, 200);
		await editor.ask("/older");
		const ms = Math.round(performance.now() - clock);
		assert.ok(ms < 5000, `it answered after ${ms} ms`);
		const here = readdirSync(own);
		assert.ok(here.length < many, "all was here before the disk went");
		for (const name of here) assert.ok([4, size].includes(statSync(`${own}/${name}`).size), `${name} is half a file`);
		return `${here.length} of ${many} are here, and it answers in ${ms} ms`;
	});
	await check("it is there again: the rest comes, byte for byte, and their folder is as it was", async () => {
		await plug();
		assert.ok((await editor.ask("/elsewhere", { copy: id })).copying);
		const last = JSON.parse((await (await fetch(`${editor.at}/elsewhere?follow=${id}`)).text()).trim().split("\n").at(-1));
		assert.deepEqual(last, { ok: true, files: 0, bytes: 0 });
		for (const name of readdirSync(media).filter((one) => one.endsWith(".mp4"))) assert.ok(readFileSync(`${media}/${name}`).equals(readFileSync(`${own}/${name}`)), name);
		assert.deepEqual(standing(), beforeCopy);
	});
	await check("without that disk all of it plays", async () => {
		await pull();
		assert.ok(!existsSync(`${second}/`));
		assert.ok((await plays(editor, id)).every((status) => status === 206));
		assert.doesNotMatch(await editor.do({ do: "media.list" }, id), /MISSING/);
	});
} finally {
	await editor.end();
	if (existsSync(`${second}/`)) await pull();
}
console.log("PASS");
