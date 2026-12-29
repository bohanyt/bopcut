// Runs the samples of the contracts against the built modules:
//   CORE_WASM=core.wasm REEL_WASM=reel.wasm node contracts/check.mjs [folder for what the modules answered]
// features.md: every block marked `sample`, in its order, on one writer. frame.md: one frame.
// A sample that is not true fails the run, and what the module answered instead is printed.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { Points, Reader, Room, Settings } from "../web/frame/read.js";
import { startModule } from "../web/host/tests/setup.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const out = process.argv[2];
const encoder = new TextEncoder();
const decoder = new TextDecoder();
const projectText = readFileSync(join(here, "samples/project.json"), "utf8");
let failed = 0;
const fail = (why) => {
	console.log(`FAIL ${why}`);
	failed += 1;
};
const keep = (name, text) => {
	if (!out) return;
	mkdirSync(out, { recursive: true });
	writeFileSync(join(out, name), text);
};

// A feature package

/** The blocks marked `sample` of a page: the call, what follows it, and what is expected. */
function samplesOf(page) {
	const blocks = Array.from(page.matchAll(/```sample\n([\s\S]*?)```/g), ([, block]) => block);
	return blocks.map((block) => {
		const sample = { call: "", body: [], answer: "", step: null };
		for (const line of block.split("\n")) {
			if (line.startsWith("> ")) sample.call = line.slice(2);
			else if (line.startsWith("| ")) sample.body.push(line.slice(2));
			else if (line.startsWith("< ")) sample.answer = line.slice(2);
			else if (line.startsWith("= ")) sample.step = JSON.parse(line.slice(2));
			else if (line.trim()) throw Error(`a line of a sample begins with >, |, < or =: ${line}`);
		}
		if (!sample.call || !sample.answer) throw Error(`a sample needs a call and an answer: ${block}`);
		return sample;
	});
}

/** `*` in an expected line stands for any count. */
const fits = (line, expected) =>
	new RegExp(`^${expected.replace(/[.+?^${}()|[\]\\]/g, "\\$&").replaceAll("*", "\\d+")}$`).test(line);

/** Whether `part` is in `whole`: every name of an object, every item of a list. */
function holds(whole, part) {
	if (Array.isArray(part))
		return Array.isArray(whole) && whole.length === part.length && part.every((item, i) => holds(whole[i], item));
	if (part && typeof part === "object")
		return !!whole && typeof whole === "object" && Object.keys(part).every((key) => holds(whole[key], part[key]));
	return whole === part;
}

function ask(module, line, body = "") {
	const answer = decoder.decode(module.call(encoder.encode(`${line}\n${body}`)));
	const cut = answer.indexOf("\n");
	return { line: cut < 0 ? answer : answer.slice(0, cut), rest: cut < 0 ? "" : answer.slice(cut + 1) };
}

function features() {
	const samples = samplesOf(readFileSync(join(here, "features.md"), "utf8"));
	const module = startModule();
	const opened = ask(module, '{"v":1,"do":"open","as":"writer","writer":"tab"}', projectText);
	if (!opened.line.includes('"ok":true')) return fail(`samples/project.json does not open: ${opened.line}`);
	const start = ask(module, '{"v":1,"do":"save"}').rest;
	if (start !== projectText) fail("samples/project.json is not saved as it was opened: put what `save` answers in its place");
	keep("project-saved.json", start);
	const told = [];
	for (const sample of samples) {
		const answer = ask(module, sample.call, sample.body.join("\n"));
		told.push(`> ${sample.call}`, `< ${answer.line}`);
		if (!fits(answer.line, sample.answer)) fail(`${sample.call}\n  answered ${answer.line}\n  not      ${sample.answer}`);
		const head = JSON.parse(answer.line);
		const sent = (head.send ?? []).map(([, length]) => length);
		const step = sent.length ? decoder.decode(encoder.encode(answer.rest).subarray(0, sent[0])) : "";
		if (step) told.push(`= ${step}`);
		if (sample.step && !(step && holds(JSON.parse(step), sample.step)))
			fail(`${sample.call}\n  sent the step ${step || "(none)"}\n  which does not hold ${JSON.stringify(sample.step)}`);
	}
	// Every step is taken back, and the bytes are those of the start.
	for (let i = 0; i < samples.length; i += 1) ask(module, '{"v":1,"do":"undo"}');
	if (ask(module, '{"v":1,"do":"save"}').rest !== start) fail("after undoing every step the project is not the one of the start");
	keep("feature-samples.txt", `${told.join("\n")}\n`);
	console.log(`${samples.length} samples of features.md were sent to the module`);
}

// The frame

/** What the reader answers, as plain objects. */
function plain(value) {
	if (value instanceof Settings) return value.all();
	if (value instanceof Points)
		return Array.from({ length: value.count }, (_, i) => [value.time(i), value.gain(i), value.media(i)]);
	if (Array.isArray(value)) return value.map(plain);
	if (value === null || typeof value !== "object") return value;
	const entries = Object.entries(value).filter(([key]) => !["lettersNow", "back", "serial"].includes(key));
	const all = Object.fromEntries(entries.map(([key, one]) => [key, plain(one)]));
	// The reader keeps its objects from frame to frame: what a kind doesn't have is left out here.
	if (all.kind === "layer" && "layer" in all) return { kind: all.kind, layer: all.layer };
	if ("css" in all && "pictures" in all && all.kind !== "blur") return { kind: all.kind, css: all.css };
	return all;
}

const MEDIA = [
	{ id: "recording", width: 1920, height: 1080, moves: true },
	{ id: "photo", width: 800, height: 600 },
];
const WIDTHS = [10, 7, 22, 16, 4, 4, 3, 1, 5, 3, 14, 5, 1, 3, 2];
const SCENE = "s";
const MOMENTS = [
	["frame.json", 60000],
	["box.json", 270000],
];

function frame(file) {
	const wasm = new WebAssembly.Instance(new WebAssembly.Module(readFileSync(file)), {}).exports;
	wasm._initialize?.();
	const handed = (text, call) => {
		const bytes = encoder.encode(text);
		const at = wasm.blood_alloc(Math.max(bytes.length, 1), 16) >>> 0;
		new Uint8Array(wasm.memory.buffer, at, bytes.length).set(bytes);
		const answer = call(at, bytes.length);
		wasm.blood_free(at, Math.max(bytes.length, 1));
		return answer;
	};
	const handle = handed(projectText, wasm.open_core);
	if (!handle) return fail("the module of reel can't read samples/project.json");
	if (handed(JSON.stringify(MEDIA), (at, size) => wasm.media_core(handle, at, size)) !== 1)
		return fail("the module of reel can't read the facts about the files");
	const [room, reader] = [new Room(wasm), new Reader()];
	for (const [sample, ticks] of MOMENTS) moment(wasm, handed, handle, room, reader, sample, ticks);
	if (handed("no such scene", (at, size) => room.fill((to, cells) => wasm.frame_core(handle, at, size, 0, to, cells))) !== null)
		fail("a scene that is not there is not answered as such");
	room.free();
	wasm.close_core(handle);
}

function moment(wasm, handed, handle, room, reader, sample, ticks) {
	const fill = () =>
		handed(SCENE, (at, size) => room.fill((to, cells) => wasm.frame_core(handle, at, size, ticks, to, cells)));
	if (fill() !== true) return fail("the module of reel has no frame for the sample");
	const cells = new Float64Array(wasm.memory.buffer, room.at, 38);
	const head = { mark: cells[0], format: cells[1], kind: cells[2] };
	if (head.mark !== 0x5245454c || head.format !== 2 || head.kind !== 1) fail(`the head of the frame is ${JSON.stringify(head)}`);
	// The tables follow each other in their order, each as wide as the layout says, and then the texts.
	for (let t = 0; t < WIDTHS.length; t += 1) {
		const [first, rows, next] = [cells[6 + 2 * t], cells[7 + 2 * t], cells[8 + 2 * t]];
		if (first + rows * WIDTHS[t] !== next) fail(`table ${t} has ${rows} rows from cell ${first}, and the next begins at ${next}: its width is not ${WIDTHS[t]}`);
	}
	const answer = `${JSON.stringify(plain(reader.read(wasm.memory.buffer, room.at)), null, "\t")}\n`;
	keep(sample, answer);
	const expected = readFileSync(join(here, "samples", sample), "utf8");
	if (answer !== expected) fail(`the frame is not samples/${sample}. The module answers:\n${answer}`);
	if (fill() !== false) fail("the same moment again is not answered as nothing new");
	console.log(`the frame of the sample is read at tick ${ticks}`);
}

if (process.env.CORE_WASM) features();
else console.log("skipped the samples of features.md: CORE_WASM names no module");
if (process.env.REEL_WASM) frame(process.env.REEL_WASM);
else console.log("skipped the sample of frame.md: REEL_WASM names no module");
console.log(failed ? `${failed} sample(s) are not true` : "every sample is true");
process.exit(failed ? 1 : 0);
