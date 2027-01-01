// Hearing a recording from its sound to its words: the page side of the speech engine (web/speech/) with a
// stand-in for the model, and the rules of the package `text` in the real module.
//   CORE_WASM=path/to/core-check.wasm node --test blood/server/tests/speech.test.mjs
import assert from "node:assert/strict";
import { test } from "node:test";
import { levels } from "../../web/speech/loudness.js";
import { chancesOf } from "../../web/speech/model.js";
import { fromBytes, soundOf } from "../../web/speech/sound.js";
import { Speech } from "../../web/speech/speech.js";
import { answer } from "../../web/speech/stand-in.js";
import { Agents } from "../agents.js";
import { makeHost, makeRooms, REAL, tempRoot } from "./setup.mjs";

const TIME = { timeout: 300000, skip: REAL ? false : "needs the real module: set CORE_WASM" };
const RATE = 16_000;

/** `seconds` of music (0.1 loud) with speech (0.4 loud) at `spoken`, and nothing at all at `nothing`. */
function recording(seconds, spoken, nothing = []) {
	const sound = new Float32Array(seconds * RATE).fill(0.1);
	for (const [a, b] of spoken) sound.fill(0.4, a * RATE, b * RATE);
	for (const [a, b] of nothing) sound.fill(0, Math.round(a * RATE), Math.round(b * RATE));
	return sound;
}

/** The worker of the stand-in. `slow` gives a test time to stop it. */
class Fake {
	static began = 0;
	static ended = 0;
	constructor(slow = 0) {
		this.slow = slow;
		Fake.began += 1;
	}
	postMessage(data) {
		setTimeout(() => this.onmessage?.({ data: answer(data) }), this.slow);
	}
	terminate() {
		this.onmessage = null;
		Fake.ended += 1;
	}
}

const reply = (status, value) => ({ status, ok: status < 300, json: async () => value });

/** The engine on recordings by their id, with the rules of the real module. What it keeps is in `kept`. */
async function engine(t, files, { fetched = [reply(200, { ok: true })], slow, memory, service } = {}) {
	const rooms = makeRooms(await tempRoot(t));
	const agents = new Agents({ rooms, makeHost, idleAfter: 0 });
	t.after(async () => {
		await agents.close();
		await rooms.close();
	});
	const made = await agents.tool("do", { ops: [{ do: "new", name: "Heard" }] });
	assert.ok(made.ok, made.why);
	const kept = [];
	const read = [];
	let turn = 0;
	const speech = new Speech({
		rules: async (name, fields) => {
			const said = await agents.tool("do", { project: made.project, ops: [{ do: `text.${name}`, ...fields }] });
			const one = said.results?.[0] ?? said;
			assert.ok(one.ok, `text.${name}: ${one.why}`);
			return one.got ?? one;
		},
		sound: async (file, from, until) => {
			read.push([file, from, until]);
			if (!files[file]) throw Error("its sound can't be read");
			return files[file].slice(from * RATE, until * RATE);
		},
		keep: async (file, words, heard) => kept.push({ file, words, heard }),
		start: () => new Fake(slow),
		fetch: async () => fetched[Math.min(turn++, fetched.length - 1)],
		pause: 1,
		memory,
		service,
	});
	return { speech, kept, read };
}

/** The seconds that were heard, joined up. */
function covered(kept) {
	const out = [];
	for (const [a, b] of kept.flatMap(({ heard }) => heard).sort((x, y) => x[0] - y[0])) {
		if (out.length && a <= out.at(-1)[1] + 0.001) out.at(-1)[1] = Math.max(out.at(-1)[1], b);
		else out.push([a, b]);
	}
	return out;
}

test("speech between music becomes words, each once, and all of the file counts as heard", TIME, async (t) => {
	const { speech, kept } = await engine(t, { take: recording(75, [[14, 42]]) });
	const told = [];
	const { done } = speech.listen({ hear: [{ media: "take", name: "take.mp4", from: 0, until: 75 }], told: (state) => told.push(state) });
	const got = await done;
	const words = kept.flatMap(({ words }) => words);
	assert.equal(got.words, words.length);
	assert.deepEqual(got.failed, []);
	assert.deepEqual(covered(kept), [[0, 75]]);
	assert.ok(words.length >= 54 && words.length <= 57, `${words.length} words`);
	assert.ok(words[0][1] >= 13.5 && words[0][1] < 14.6 && words.at(-1)[2] <= 42.6, `from ${words[0]} to ${words.at(-1)}`);
	for (let i = 1; i < words.length; i++) {
		assert.ok(words[i][1] >= words[i - 1][2] - 0.001, `${words[i - 1]} and ${words[i]} lie over each other`);
		assert.ok(words[i][1] - words[i - 1][2] < 0.8, `a word is missing after ${words[i - 1]}`);
	}
	// The language was found: the stand-in marks every other one.
	assert.ok(words.every(([text]) => /^[a-z]+$/.test(text)), "in Indonesian");
	assert.equal(told[0].stage, "start");
	assert.equal(told.at(-1).done, 75);
	assert.equal(speech.now, null);
	// The words come as they are written, each with how sure the model was.
	assert.deepEqual(told.flatMap(({ stage, words }) => (stage === "words" ? words : [])), words);
	assert.ok(words.every(([text, , , sure]) => sure === (text === "five" ? 0.3 : 0.9)), JSON.stringify(words.slice(0, 8)));
});

test("a language that was asked for is taken, and music alone has no words", TIME, async (t) => {
	const { speech, kept } = await engine(t, { take: recording(12, [[2, 6]]), song: recording(20, []) });
	const got = await speech.listen({ hear: [{ media: "take", from: 0, until: 12 }, { media: "song", from: 0, until: 20 }], language: "ms" }).done;
	assert.ok(kept.filter(({ file }) => file === "take").flatMap(({ words }) => words).every(([text]) => text.endsWith("-ms")));
	const song = kept.filter(({ file }) => file === "song");
	assert.deepEqual([song.flatMap(({ words }) => words), covered(song)], [[], [[0, 20]]]);
	assert.ok(got.words > 0);
});

test("a long recording is read in parts, and no word is lost or said twice where they meet", TIME, async (t) => {
	// A voice alone, with a pause every two seconds.
	const pauses = Array.from({ length: 349 }, (_, i) => [2 * i + 1.7, 2 * i + 2]);
	const { speech, kept, read } = await engine(t, { talk: recording(700, [[0, 700]], pauses) });
	await speech.listen({ hear: [{ media: "talk", from: 0, until: 700 }] }).done;
	assert.equal(read.length, 2);
	assert.ok(read.every(([, from, until]) => until - from <= 600) && read[1][1] < 600 && read[1][1] > 560, JSON.stringify(read));
	assert.deepEqual(covered(kept), [[0, 700]]);
	const words = kept.flatMap(({ words }) => words);
	for (let i = 1; i < words.length; i++) {
		assert.ok(words[i][1] >= words[i - 1][2] - 0.001, `${words[i - 1]} and ${words[i]}`);
		assert.ok(words[i][1] - words[i - 1][2] < 1.3, `nothing between ${words[i - 1]} and ${words[i]}`);
	}
});

test("a stop keeps what was heard, ends the worker, and the next one can begin", TIME, async (t) => {
	const { speech, kept } = await engine(t, { take: recording(100, [[0, 100]]) }, { slow: 5 });
	const before = Fake.ended;
	const run = speech.listen({ hear: [{ media: "take", from: 0, until: 100 }] });
	assert.throws(() => speech.listen({ hear: [] }), /listening already/);
	while (!kept.some(({ words }) => words.length)) await new Promise((done) => setTimeout(done, 2));
	run.stop();
	await assert.rejects(run.done, (error) => error.code === "stopped");
	const [[from, until]] = covered(kept);
	assert.ok(from === 0 && until > 0 && until < 100);
	assert.equal(Fake.ended, before + 1);
	const count = kept.length;
	await new Promise((done) => setTimeout(done, 30));
	assert.equal(kept.length, count, "nothing comes after a stop");
	assert.ok((await speech.listen({ hear: [{ media: "take", from: until, until: 100 }] }).done).words > 0);
	assert.deepEqual(covered(kept), [[0, 100]]);
});

test("who asks waits for a run in the background, and is refused only beside one that is seen", TIME, async (t) => {
	const asked = [];
	const gates = [];
	const hear = (sound, { names }) => new Promise((done) => {
		asked.push(names);
		gates.push(() => done([{ nobody: 0, sure: -0.2, words: [[names, 1, 1.4]] }]));
	});
	const { speech, kept } = await engine(t, { take: recording(5, [[0, 5]]), line: recording(5, [[0, 5]]) }, { service: async () => ({ name: "Made up", hear }) });
	const until = async (count) => {
		while (asked.length < count) await new Promise((done) => setTimeout(done, 2));
	};
	const ask = (media, names, more) => speech.listen({ hear: [{ media, from: 0, until: 5 }], language: "en", names, model: "service", ...more });
	const quiet = ask("take", "quiet", { isQuiet: true });
	await until(1);

	// Stopped while it waits: it ends at once, and the one in the background goes on.
	const given = ask("line", "given up");
	given.stop();
	await assert.rejects(given.done, ({ code }) => code === "stopped");
	assert.equal(speech.now, quiet);

	const seen = ask("line", "seen");
	assert.throws(() => ask("line", "third"), /listening already/);
	await new Promise((done) => setTimeout(done, 20));
	assert.deepEqual(asked, ["quiet"], "one at a time");
	gates[0]();
	assert.equal((await quiet.done).words, 1);
	assert.equal(speech.now, seen);
	await until(2);
	gates[1]();
	assert.equal((await seen.done).words, 1);
	assert.deepEqual([asked, kept.map(({ file }) => file), speech.now], [["quiet", "seen"], ["take", "line"], null]);
});

test("how long it takes is known from the last time", TIME, async (t) => {
	const kept = new Map();
	const memory = { getItem: (key) => kept.get(key) ?? null, setItem: (key, value) => kept.set(key, value) };
	const hear = [{ media: "take", from: 0, until: 100 }];
	const { speech } = await engine(t, { take: recording(100, [[0, 100]]) }, { slow: 300, memory });
	assert.equal(speech.about(hear), null);
	const lefts = [];
	await speech.listen({ hear, told: ({ left }) => left !== undefined && lefts.push(left) }).done;
	assert.ok(lefts.length > 1 && lefts.at(-1) === 0 && lefts[0] >= lefts.at(-2), JSON.stringify(lefts));
	const speed = Number(kept.get("speech.speed.small"));
	assert.ok(speed > 1 && speech.about(hear) === Math.round(100 / speed) && speech.about(hear, "base") === null, `${speed}`);
});

test("one file that can't be read does not stop the others; a model that can't be fetched stops all", TIME, async (t) => {
	const { speech, kept } = await engine(t, { take: recording(12, [[2, 6]]) });
	const got = await speech.listen({ hear: [{ media: "gone", name: "gone.mp4", from: 0, until: 5 }, { media: "take", from: 0, until: 12 }] }).done;
	assert.deepEqual(got.failed, [{ media: "gone", name: "gone.mp4", why: "its sound can't be read" }]);
	assert.ok(kept.every(({ file }) => file === "take") && got.words > 0);

	const states = [];
	const away = await engine(t, {}, { fetched: [reply(202, { ok: true, fetching: { part: 0.5, bytes: 5, of: 10, left: 3 } }), reply(502, { ok: false, kind: "away", why: "There is no internet." })] });
	await assert.rejects(away.speech.listen({ hear: [{ media: "take", from: 0, until: 1 }], told: (state) => states.push(state) }).done, (error) => error.code === "away" && /no internet/.test(error.message));
	assert.deepEqual(states, [{ stage: "model", part: 0.5, bytes: 5, of: 10, left: 3 }]);
});

test("a service hears long stretches, cut where it is quiet, and what it made up is left out", TIME, async (t) => {
	const files = { take: recording(610, [[5, 580], [590, 600]], [[590.2, 590.6]]), still: new Float32Array(20 * RATE) };
	const asked = [];
	const hear = async (sound, { language, names }) => {
		asked.push([sound.length / RATE, language, names]);
		return [{ nobody: 0, sure: -0.2, words: [["so", 6, 6.4], ["this", 7, 7.3]] }, { nobody: 0.9, sure: -1.5, words: [["Thanks", 2, 2.4]] }];
	};
	const { speech, kept } = await engine(t, files, { service: async () => ({ name: "Made up", hear }) });
	const got = await speech.listen({ hear: [{ media: "take", from: 0, until: 610 }, { media: "still", from: 0, until: 20 }], language: "id", names: "Ubud", model: "service" }).done;
	assert.deepEqual([got.failed, got.heard, asked.length, asked[0].slice(1)], [[], 630, 2, ["id", "Ubud"]]);
	assert.ok(asked[0][0] > 590.2 && asked[0][0] < 590.6, `${asked[0][0]}`);
	assert.deepEqual(kept[0].words.map(([text]) => text), ["so", "this"]);
	assert.deepEqual(kept.at(-1), { file: "still", words: [], heard: [[0, 20]] });
	assert.equal(kept[0].heard[0][1], kept[1].heard[0][0]);

	const busy = await engine(t, files, { service: async () => ({ name: "Made up", hear: () => Promise.reject(Error("Enough for now.")) }) });
	await assert.rejects(busy.speech.listen({ hear: [{ media: "take", from: 0, until: 5 }], model: "service" }).done, ({ code, message }) => code === "service" && message === "Enough for now.");
	const gone = await engine(t, files);
	await assert.rejects(gone.speech.listen({ hear: [{ media: "take", from: 0, until: 5 }], model: "service" }).done, ({ code }) => code === "service");
});

test("how loud a sound is, and its samples from bytes", () => {
	const sound = new Float32Array(RATE).fill(0.1);
	sound.fill(0, 0, RATE / 2);
	const loud = levels(sound, RATE, 0.05);
	assert.equal(loud.length, 20);
	assert.deepEqual([loud[0], loud[19]], [-120, -20]);
	assert.deepEqual([...fromBytes(Int16Array.of(0, 16384, -32768).buffer)], [0, 0.5, -1]);
});

test("the page asks the server for the sound, and hears why there is none", async () => {
	const asked = [];
	const sound = soundOf({
		voice: (file, from, until) => `/voice/p/${file}?from=${from}&until=${until}`,
		whole: (file) => `/media/p/${file}`,
		fetch: async (url) => {
			asked.push(url);
			if (url.includes("bad")) return { ok: false, status: 422, json: async () => ({ why: "It has no sound." }) };
			if (url.startsWith("/voice/p/old")) return { ok: false, status: 501, json: async () => ({}) };
			if (url.startsWith("/media/p/old")) return { ok: true, status: 200, headers: new Headers({ "content-length": "900000000" }), body: null };
			return { ok: true, status: 200, arrayBuffer: async () => Int16Array.of(16384).buffer };
		},
	});
	assert.deepEqual([...(await sound("take", 1, 2))], [0.5]);
	await assert.rejects(sound("bad", 0, 1), /It has no sound\./);
	await assert.rejects(sound("old", 0, 1), /too large to be read without FFmpeg/);
	assert.deepEqual(asked, ["/voice/p/take?from=1&until=2", "/voice/p/bad?from=0&until=1", "/voice/p/old?from=0&until=1", "/media/p/old"]);
});

test("a word is as sure as its least likely part", () => {
	const parts = [" Ha", "lo", " sem", "ua", ",", " ap", "a"];
	const decode = (tokens) => {
		// As the library does.
		if (tokens.length === 0) throw new Error("nothing to decode");
		return tokens.map((i) => parts[i]).join("");
	};
	const letters = [0.9, 0.5, 0.8, 0.7, 0.3, 0.95, 0.99].map((chance, i) => [i, chance]);
	assert.deepEqual(chancesOf([" Halo", " semua,", " apa"], letters, decode), [0.5, 0.3, 0.95]);
	assert.deepEqual(chancesOf([], [], decode), []);
});
