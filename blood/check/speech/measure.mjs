// Hears clips with the worker of web/speech in Chrome, as the editor does, and says how much was right:
//   PLAYWRIGHT=… node measure.mjs CLIPS MODELS NAME LANGUAGE [noise|names|found]
// CLIPS is what clips.mjs and times.py wrote, MODELS a folder with the folder NAME in it. "noise" lays
// noise 10 dB below the voice under it, "names" hands the model a list of 30 names, those of the sentence among
// those of others, and "found" takes the language it finds itself. Writes CLIPS/result.json; nothing fails for being wrong.
import { readFileSync, writeFileSync } from "node:fs";
import { readFile, stat } from "node:fs/promises";
import { createServer } from "node:http";
import { cpus } from "node:os";
import { fileURLToPath } from "node:url";
import { at, compare, wordsOf } from "./score.mjs";

const [clipsAt, modelsAt, name, language, way = ""] = process.argv.slice(2);
const { chromium } = await import(process.env.PLAYWRIGHT);
const own = fileURLToPath(new URL("../../web/speech/", import.meta.url));
const TYPES = { js: "text/javascript", mjs: "text/javascript", wasm: "application/wasm", json: "application/json", html: "text/html" };

const server = createServer(async (request, response) => {
	const { pathname } = new URL(request.url, "http://here");
	const [, first, ...rest] = pathname.split("/");
	const folder = { speech: own, models: `${modelsAt}/`, clips: `${clipsAt}/` }[first];
	const headers = { "cross-origin-opener-policy": "same-origin", "cross-origin-embedder-policy": "require-corp", "content-type": TYPES[pathname.split(".").at(-1)] ?? "application/octet-stream" };
	try {
		const bytes = pathname === "/" ? "<!doctype html><title>speech</title>" : await readFile(folder + rest.join("/"));
		response.writeHead(200, { ...headers, ...(pathname === "/" && { "content-type": TYPES.html }) }).end(bytes);
	} catch {
		response.writeHead(404, headers).end();
	}
});
await new Promise((done) => server.listen(0, "127.0.0.1", done));
const here = `http://127.0.0.1:${server.address().port}`;

const browser = await chromium.launch({ channel: "chrome", headless: true });
const page = await browser.newPage();
page.on("console", (line) => line.type() === "error" && !/404/.test(line.text()) && console.log("page:", line.text()));
page.setDefaultTimeout(0);
await page.goto(here);
await page.evaluate(() => {
	const worker = new Worker("/speech/worker.js", { type: "module" });
	let next = 1;
	const asked = new Map();
	worker.onmessage = ({ data }) => asked.get(data.id)(data);
	worker.onerror = (event) => { for (const done of asked.values()) done({ ok: false, why: event.message || "the worker does not load" }); };
	window.ask = async (what, fields) => {
		const id = next++;
		const began = performance.now();
		const { ok, got, why } = await new Promise((done) => {
			asked.set(id, done);
			worker.postMessage({ id, do: what, ...fields });
		});
		if (!ok) throw Error(`${what}: ${why}`);
		return { ...got, took: (performance.now() - began) / 1000 };
	};
	window.clip = async (id, noise) => {
		const samples = new Int16Array(await (await fetch(`/clips/${id}.raw`)).arrayBuffer());
		const sound = Float32Array.from(samples, (x) => x / 32768);
		if (noise) {
			const loud = Math.sqrt(sound.reduce((sum, x) => sum + x * x, 0) / sound.length) * 10 ** (-10 / 20);
			let low = 0;
			// Noise with more of the low tones, as in a room, always the same.
			let seed = 7;
			for (let i = 0; i < sound.length; i++) {
				seed = (seed * 16807) % 2147483647;
				low = 0.9 * low + (seed / 1073741824 - 1);
				sound[i] += low * loud * 0.755;
			}
		}
		return sound;
	};
});

const loaded = await page.evaluate(([from, model]) => ask("load", { from, name: model }), [`${here}/models/`, name]);
console.log(`${name} loaded in ${loaded.took.toFixed(1)} s, ${loaded.threads} thread(s), ${cpus().length} × ${cpus()[0].model}`);

const clips = JSON.parse(readFileSync(`${clipsAt}/clips.json`, "utf8"));
const times = (await stat(`${clipsAt}/times.json`).catch(() => null)) ? JSON.parse(readFileSync(`${clipsAt}/times.json`, "utf8")) : {};
const sum = { said: 0, right: 0, other: 0, missing: 0, more: 0, long: 0, writing: 0, doubting: 0 };
const starts = [];
const ends = [];
const nobody = [];
const chances = { right: [], wrong: [] };
const names = { said: 0, right: 0 };
// As a person would have them in a list for the whole project.
const known = [...new Set(clips.flatMap((clip) => clip.names))];
const sure = [];
const found = {};
const rows = [];
for (const { id, text, long, names: own } of clips) {
	const from = known.length ? Number(id.slice(1)) % known.length : 0;
	const others = [...known.slice(from), ...known.slice(0, from)].filter((one) => !own.includes(one)).slice(0, Math.max(0, 30 - own.length));
	const list = way === "names" ? [...own, ...others].sort().join(", ") : "";
	const got = await page.evaluate(async ([clip_, language_, noise_, names_]) => {
		const sound = await clip(clip_, noise_);
		const doubt = await ask("doubt", { sound });
		return { doubt, write: await ask("write", { sound, language: language_ || doubt.languages[0][0], names: names_ }) };
	}, [id, way === "found" ? "" : language, way === "noise", list]);
	const said = wordsOf(text);
	// One word of the model may be several here ("orang-orang"): each has its share of the time.
	const heard = got.write.words.flatMap(([word, start, end, chance]) => {
		const parts = wordsOf(word);
		return parts.map((part, i) => [part, start + ((end - start) * i) / parts.length, start + ((end - start) * (i + 1)) / parts.length, chance]);
	});
	const { pairs, ...counts } = compare(said, heard.map(([word]) => word));
	for (const key of ["right", "other", "missing", "more"]) sum[key] += counts[key];
	sum.said += said.length;
	const right = new Map(pairs);
	const fits = new Set(right.values());
	heard.forEach(([, , , chance], j) => chances[fits.has(j) ? "right" : "wrong"].push(chance));
	const special = new Set(own.flatMap(wordsOf));
	said.forEach((word, i) => {
		if (!special.has(word)) return;
		names.said += 1;
		if (right.has(i)) names.right += 1;
	});
	sum.long += long;
	sum.writing += got.write.took;
	sum.doubting += got.doubt.took;
	nobody.push(got.doubt.nobody);
	sure.push(got.write.sure);
	const first = got.doubt.languages[0][0];
	found[first] = (found[first] ?? 0) + 1;
	const real = times[id]?.length === said.length ? times[id] : null;
	if (real) for (const [i, j] of pairs) {
		starts.push(heard[j][1] - real[i][1]);
		ends.push(heard[j][2] - real[i][2]);
	}
	rows.push({ id, said: said.join(" "), heard: heard.map(([word]) => word).join(" "), ...counts, sure: got.write.sure, nobody: got.doubt.nobody, words: got.write.words });
	if (rows.length <= 5 || counts.right < 0.6 * said.length) console.log(`${id} said:  ${said.join(" ")}\n${id} heard: ${heard.map(([word]) => word).join(" ")}`);
}

// What it makes of sound with no voice in it.
const empty = await page.evaluate(async (language_) => {
	const rate = 16_000;
	const made = {
		silence: () => 0,
		hiss: () => 0.1 * (2 * Math.random() - 1),
		chord: (i) => 0.08 * [220, 277, 330, 440].reduce((sum_, tone) => sum_ + Math.sin((2 * Math.PI * tone * i) / rate), 0),
		beat: (i) => 0.5 * Math.exp((-12 * (i % (rate / 2))) / rate) * Math.sin((2 * Math.PI * 70 * i) / rate) + 0.05 * Math.sin((2 * Math.PI * [262, 330, 392, 523][Math.floor((4 * i) / rate) % 4] * i) / rate),
	};
	const out = {};
	for (const [kind, wave] of Object.entries(made)) {
		const sound = Float32Array.from({ length: 10 * rate }, (_, i) => wave(i));
		const { nobody: none } = await ask("doubt", { sound });
		const { words, sure: how } = await ask("write", { sound, language: language_ });
		out[kind] = { nobody: none, sure: how, words: words.map(([word]) => word).join(" ") };
	}
	return out;
}, language);

const percent = (x) => `${(100 * x).toFixed(1)} %`;
const spread = (list) => [0.1, 0.5, 0.9].map((p) => at(list, p).toFixed(2)).join(" / ");
const near = (list, limit) => percent(list.filter((x) => Math.abs(x) <= limit).length / (list.length || 1));
const result = {
	name, language, way, names, clips: clips.length, words: sum.said,
	...sum, right: sum.right / sum.said, wrong: (sum.other + sum.missing + sum.more) / sum.said, threads: loaded.threads, found, empty,
};
writeFileSync(`${clipsAt}/result.json`, JSON.stringify({ ...result, rows }));
console.log(`
=== ${name}, ${language}${way && `, ${way}`}: ${clips.length} clips, ${sum.said} words, ${Math.round(sum.long)} s
words right   ${percent(result.right)} (other ${sum.other}, missing ${sum.missing}, too many ${sum.more}: ${percent(result.wrong)} errors)
language      ${JSON.stringify(found)}
speed         ${(sum.long / sum.writing).toFixed(2)} s of sound a second with the words, ${(sum.doubting / clips.length).toFixed(2)} s for one doubt, ${loaded.threads} thread(s)
starts        ${starts.length} words; seconds late, 10 / 50 / 90 %: ${spread(starts)}; within 0.1 s ${near(starts, 0.1)}, 0.2 s ${near(starts, 0.2)}, 0.5 s ${near(starts, 0.5)}
ends          seconds late, 10 / 50 / 90 %: ${spread(ends)}; within 0.2 s ${near(ends, 0.2)}
nobody        with a voice, 10 / 50 / 90 %: ${nobody[0] === null ? "never said" : spread(nobody)}, highest ${Math.max(...nobody).toFixed(2)}; sure ${spread(sure)}
names         ${names.right} of ${names.said} right (${percent(names.right / names.said)})
unsure words  ${[0.3, 0.4, 0.5, 0.6, 0.7, 0.8].map((limit) => `under ${limit}: ${percent(chances.wrong.filter((x) => x < limit).length / chances.wrong.length)} of the wrong, ${percent(chances.right.filter((x) => x < limit).length / chances.right.length)} of the right`).join("; ")}
without voice ${Object.entries(empty).map(([kind, { nobody: none, sure: how, words }]) => `${kind}: nobody ${none?.toFixed(2)}, sure ${how.toFixed(2)}, "${words.slice(0, 60)}"`).join("; ")}`);
await browser.close();
server.close();
