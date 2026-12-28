// What stays in memory: nothing after a film is closed, and a bounded part of a project with many files and clips.
//
//   SCRATCH=<a folder outside the repository, with media/ from make-media.sh and core.wasm> node keeps-run.mjs

import { memoryOf, open, reached, serve, tally } from "./lib.mjs";
import { files, place, project, sound, T, text, video } from "./projects.mjs";

const t = tally();
const { server } = await serve();
const { chrome, tab, said } = await open("keeps.html", { gpu: true });
const ask = (what, x) => tab.evaluate(([w, y]) => window.check[w](y), [what, x]);
const part = async (what, work) => {
	try {
		await work();
	} catch (e) {
		t.fail(`${what}: ${String(e?.stack ?? e).slice(0, 700)}`);
	}
};
const told = (one) => Object.entries(one).map(([name, n]) => `${name} ${Math.round(n * 100) / 100}`).join(", ");
const KINDS = [...["Show", "Player", "Drawer", "Sources", "Videos", "Mix", "Input"].map((name) => `check.kinds.${name}`), "AudioContext", "AudioBuffer", "AudioNode", "HTMLCanvasElement", "OffscreenCanvas", "GPUDevice", "GPUTexture", "VideoFrame", "Blob", "Response", "Promise", "Map", "ArrayBuffer"];
const ITEMS = ["textures", "buffers", "frames", "sounds", "bitmaps", "decoders", "clocks"];

await part("opened and closed", async () => {
	const film = { text: project(), files };
	const seen = [];
	let open = null;
	let kinds = null;
	let last = null;
	for (let i = 0; i < 4; i++) {
		const { during, after } = await ask("rounds", { ...film, times: 5 });
		open ??= during;
		seen.push({ ...after, ...(await memoryOf(tab)) });
		console.log(`       after ${5 * (i + 1)} times: ${told(seen.at(-1))}`);
		const now = await reached(tab, KINDS);
		console.log(`       still reached: ${told(now)}`);
		kinds ??= now;
		last = now;
	}
	const OURS = ["Show", "Player", "Drawer", "Sources", "Videos", "Mix", "Input", "AudioContext", "HTMLCanvasElement", "OffscreenCanvas", "GPUTexture"];
	t.check(OURS.every((name) => last[name] <= kinds[name]) && last.Show <= 1 && last.Input <= 1, "and nothing of a closed film is reached any more, though the graphics device lives on", OURS.map((name) => `${name} ${last[name]}`).join(", "));
	const quiet = (audio) => project({ audio });
	const short = { type: "audio", sourceType: "upload", id: "tone", name: "tone", mediaId: "tone.wav", startTime: 0, duration: 3 * T, trimStart: 0, trimEnd: T, sourceDuration: 4 * T, params: sound };
	const shortFiles = [...files, { id: "tone.wav" }];
	const ways = {
		"never played": { plays: false },
		"without a still": { stills: false },
		"without sounds": { text: quiet([]) },
		"with a short sound": { text: quiet([{ id: "t3", name: "Sound", type: "audio", muted: false, elements: [short] }]), files: shortFiles },
		"with one clock of the sound for all": { shares: true },
	};
	for (const [what, more] of Object.entries(ways)) {
		const before = await memoryOf(tab, { purged: true });
		await ask("rounds", { ...film, times: 5, ...more });
		const after = await memoryOf(tab);
		const purged = await memoryOf(tab, { purged: true });
		console.log(`       5 times, ${what}: ${["heap", "bytes", "page", "card"].map((name) => `${name} ${(after[name] - before[name]).toFixed(2)}`).join(", ")} MB more; page ${purged.page - before.page} MB more when it had to save`);
	}
	await ask("hush");
	const pages = [(await memoryOf(tab, { purged: true })).page];
	for (let i = 0; i < 2; i++) {
		await ask("bare", { name: "long.wav", times: 20 });
		pages.push((await memoryOf(tab)).page);
	}
	console.log(`       the browser alone, 20 and 40 times the start of the long sound: page ${pages.join(", ")} MB`);
	for (let i = 0; i < 3; i++) {
		await ask("rounds", { ...film, times: 20 });
		pages.push((await memoryOf(tab)).page);
	}
	console.log(`       the film 20, 40 and 60 times more: page ${pages.slice(3).join(", ")} MB`);
	t.check(open.textures > 0 && open.buffers > 0 && open.frames > 0 && open.decoders > 0 && open.clocks === 1, "while a film plays the counters see what it holds", told(open));
	const [first, end] = [seen[0], seen.at(-1)];
	t.check(seen.every((one) => ITEMS.every((name) => one[name] === 0)), "opened, played and closed 20 times: every texture, buffer, frame, sound, picture, decoder and clock is let go");
	t.check(end.moduleMB === first.moduleMB && end.heap - first.heap < 0.5 && end.bytes - first.bytes < 0.5, "the memory of the module and of the page's objects stays flat", `module ${first.moduleMB.toFixed(1)} to ${end.moduleMB.toFixed(1)} MB, objects ${first.heap} to ${end.heap} MB, their arrays ${first.bytes} to ${end.bytes} MB, the whole process ${first.page} to ${end.page} MB`);
	const { after } = await ask("rounds", { ...film, times: 3, own: true });
	t.check(ITEMS.every((name) => after[name] === 0), "so it is with a graphics device of its own each time", told(after));
});

await part("a wide project", async () => {
	const name = (kind, i) => `${kind}-${i}`;
	const list = [...Array.from({ length: 60 }, (_, i) => ({ id: name("video", i), width: 320, height: 180, silent: true })), ...Array.from({ length: 20 }, (_, i) => ({ id: name("photo", i), width: 3000, height: 2000 })), ...Array.from({ length: 20 }, (_, i) => ({ id: name("sound", i) }))];
	// 1,000 clips on 700 seconds: each fourth of the main track is a photo, words stand above every third second.
	const main = Array.from({ length: 700 }, (_, i) => (i % 4 === 3 ? { type: "image", id: `m${i}`, name: `m${i}`, mediaId: name("photo", Math.floor(i / 4) % 20), startTime: i * T, duration: T, trimStart: 0, trimEnd: 0, hidden: false, params: place } : video(`m${i}`, i, 1, i % 2, { mediaId: name("video", (i * 7) % 60) })));
	const words = Array.from({ length: 200 }, (_, i) => text(`w${i}`, i * 3.5, 1, `Words ${i}`));
	const sounds = Array.from({ length: 100 }, (_, i) => ({ type: "audio", sourceType: "upload", id: `s${i}`, name: `s${i}`, mediaId: name("sound", i % 20), startTime: i * 7 * T, duration: 3 * T, trimStart: 0, trimEnd: T, sourceDuration: 4 * T, params: sound }));
	const film = project({ seconds: 700, main, overlay: [{ id: "t2", name: "Text", type: "text", hidden: false, elements: words }], audio: [{ id: "t3", name: "Sound", type: "audio", muted: false, elements: sounds }] });
	const { opened, seconds } = await ask("wide", { text: film, files: list, photo: [3000, 2000] });
	t.check(seconds === 700, "a project of 100 files and 1,000 clips opens", `${(film.length / 1e6).toFixed(1)} MB of text, ${opened} ms`);
	const before = await memoryOf(tab);
	const out = await ask("walk", { times: Array.from({ length: 280 }, (_, i) => (i * 2.5 + 0.1) % 700), plays: Array.from({ length: 14 }, (_, i) => i * 49 + 0.5) });
	const after = await memoryOf(tab);
	const { most } = out;
	console.log(`       at most: ${told(most)}`);
	console.log(`       memory before: ${told(before)}; after: ${told(after)}`);
	t.check(out.notes.length === 0, "nothing in it could not be shown or heard", JSON.stringify(out.notes));
	t.check(most.decoders <= 10 && most.videoFiles <= 16 && most.soundFiles <= 12, "of 60 videos and 20 sounds only a few are open at a time", `${most.decoders} decoders, ${most.videoFiles} videos, ${most.soundFiles} sounds`);
	t.check(most.photoBytes <= 384 * 1024 * 1024 + 2 * 24e6 && most.keptBytes <= 512 * 1024 * 1024 + 2 * 32e6, "of 480 MB of photos what is kept stays below its bounds", `${(most.photoBytes / 1e6).toFixed(0)} MB decoded, ${(most.keptBytes / 1e6).toFixed(0)} MB on the card`);
	t.check(out.middle < 16, "a moment of it is drawn within a picture of the screen, or nearly so", `${out.middle.toFixed(1)} ms in the middle, ${out.slowest.toFixed(0)} ms at worst`);
	const left = await ask("end");
	t.check(ITEMS.every((one) => left[one] === 0), "and closed, it lets go of all of it", told(left));
});

const bad = said.filter((line) => /Uncaught|Unhandled|invalid/i.test(line));
t.check(bad.length === 0, "nothing failed unseen", bad.slice(0, 4).join(" | "));
await chrome.close();
server.close();
console.log(t.failed ? `${t.failed} failed` : "all passed");
process.exit(t.failed ? 1 : 0);
