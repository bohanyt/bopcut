// A project that is edited in the editor before this one and here, again and again, in two folders of that editor, with
// its script, its files and its file damaged now and then (older.js): what was edited here is never replaced, what is
// newer there always comes, and nothing there changes. A run that fails says what was done: SEEDS=100 tries more of them.
//   CORE_WASM=path/to/core-check.wasm node --test blood/server/tests/older-both.test.mjs
import assert from "node:assert/strict";
import { mkdir, readFile, rename, utimes, writeFile } from "node:fs/promises";
import { test } from "node:test";
import { editor } from "./older-editor.mjs";
import { everything, presentIn } from "./older-kit.mjs";
import { fileText, REAL, tempRoot } from "./setup.mjs";

const STEPS = 40;
/** Numbers from 0 to below `n`, the same ones for the same seed. */
function dice(seed) {
	let at = seed * 2654435761;
	return (n) => {
		at = (Math.imul(at ^ (at >>> 15), 2246822519) + 0x9e3779b9) >>> 0;
		return Math.floor((at / 2 ** 32) * n);
	};
}

for (let seed = 1; seed <= Number(process.env.SEEDS ?? 6); seed += 1)
	test(`edited on both sides, run ${seed}`, { timeout: 60000, skip: REAL ? false : "needs the real module: set CORE_WASM" }, async (t) => {
		const roll = dice(seed);
		const places = [await tempRoot(), await tempRoot()];
		const { id } = await presentIn(places[0]);
		// Another project of the same id, or a copy of the same one.
		await presentIn(places[1], (project) => {
			if (seed % 2) project.metadata.createdAt = "2026-02-02T03:04:05.000Z";
		});
		const { older, agents, root, rooms } = await editor(t);
		for (const place of places) {
			await mkdir(`${place}/workspace/scripts`, { recursive: true });
			await older.choose(place);
		}
		const edited = new Set();
		const done = [];
		const so = () => done.join("\n");
		// That editor saves at another moment each time.
		let clock = Date.now() - 1e7;
		const write = async (path, text, time = (clock += 5000)) => {
			await writeFile(`${path}.tmp`, text);
			await utimes(`${path}.tmp`, time / 1000, time / 1000);
			await rename(`${path}.tmp`, path);
		};
		const here = async () => Object.fromEntries(await Promise.all((await rooms.list()).map(async (one) => [one, [await fileText(root, one), await readFile(`${root}/${one}/kept/script.json`, "utf8").catch(() => "")].join()])));

		for (let n = 1; n <= STEPS; n += 1) {
			const which = roll(3) ? 0 : 1;
			const place = places[which];
			const path = `${place}/projects/${id}/project.json`;
			const text = await readFile(path, "utf8");
			const what = roll(8);
			if (what < 2) {
				const project = JSON.parse(text);
				project.metadata.name = `Edit ${n}`;
				await write(path, JSON.stringify(project));
				done.push(`${n}: edited in folder ${which}`);
			} else if (what === 2) {
				await writeFile(`${place}/workspace/scripts/${id}.txt`, `A01. Line ${n}`);
				done.push(`${n}: a script in folder ${which}`);
			} else if (what === 3) {
				await writeFile(`${place}/projects/${id}/media/more-${n}.mp4`, `film ${n}`);
				done.push(`${n}: a file in folder ${which}`);
			} else if (what === 4) {
				const all = await rooms.list();
				if (!all.length) continue;
				const one = all[roll(all.length)];
				assert.match((await agents.tool("do", { project: one, ops: [{ do: "place", text: `Mine ${n}`, duration: 1, id: `mine-${n}` }] })).text, /ok/);
				edited.add(one);
				done.push(`${n}: edited here, ${one}`);
			} else if (what === 5) {
				await write(path, text.slice(0, 2000), clock - 3600000);
				const before = await here();
				assert.ok(!Object.values((await older.look()).newer).some(({ of }) => path.startsWith(of)), `${so()}\n${n}: a damaged one is no newer one`);
				assert.deepEqual(await here(), before);
				await write(path, text);
				done.push(`${n}: damaged and whole again in folder ${which}`);
			} else {
				const there = await Promise.all(places.map((place) => everything(place, true)));
				const { projects, newer } = await older.look();
				for (const [folder, isNewer] of [...projects.map((one) => [one.folder, false]), ...Object.values(newer).map(({ of }) => [of, true])]) {
					const before = await here();
					const { id: as, made } = await older.take(folder, { newer: isNewer });
					done.push(`${n}: folder ${places.findIndex((place) => folder.startsWith(place))} came as ${as}, ${made}`);
					// The same text lies in both folders as long as nobody edited one: then it came with the first.
					if (!made) assert.equal(...(await Promise.all(places.map((place) => readFile(`${place}/projects/${id}/project.json`, "utf8")))), so());
					const after = await here();
					for (const one of Object.keys(before)) {
						if (after[one] === before[one]) continue;
						assert.deepEqual([one, made, edited.has(one)], [as, "over", false], so());
					}
					assert.equal(JSON.parse(await fileText(root, as)).metadata.name.startsWith(JSON.parse(await readFile(`${folder}/project.json`, "utf8")).metadata.name), true, so());
				}
				const look = await older.look();
				assert.deepEqual([look.projects, look.newer], [[], {}], so());
				assert.deepEqual(await Promise.all(places.map((place) => everything(place, true))), there, so());
			}
		}
	});
