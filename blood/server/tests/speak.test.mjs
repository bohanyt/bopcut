// A voice from text (speak.js, speak-http.js), with made-up services and programs: no real one is asked, and no key is real.
//   CORE_WASM=core-check.wasm node --test blood/server/tests/speak.test.mjs

import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { Agents } from "../agents.js";
import { Files } from "../files.js";
import { Outside } from "../outside.js";
import { newest, ownVoice, readWave, serviceOf, Speaker, VOICES, waveOf, wordsIn } from "../speak.js";
import { speakHandler } from "../speak-http.js";
import { fakeVoices, GOOGLE_KEY, GROQ_KEY, ROUTER_KEY, saidIn, servicesAt } from "./fake-voices.mjs";
import { fileText, makeRooms, REAL, tempRoot } from "./setup.mjs";

const TIME = { timeout: 60000 };
const WIRED = { timeout: 60000, skip: REAL ? false : "needs the real module: set CORE_WASM" };
const HEARD = { ...WIRED, skip: WIRED.skip || (hasFFmpeg() ? false : "needs FFmpeg") };
const FAKE = fileURLToPath(new URL("./fake-tts.mjs", import.meta.url));
const own = (...how) => [process.execPath, FAKE, ...how];
const NOWHERE = { command: [], voiceModel: "", wordsModel: "", groqFile: "", ffmpeg: "no-ffmpeg", pause: 1 };

function hasFFmpeg() {
	try {
		execFileSync("ffmpeg", ["-version"], { stdio: "ignore", windowsHide: true });
		return true;
	} catch {
		return false;
	}
}

/** A speaker whose services are a server on this computer. */
async function speakerAt(t, root, how = {}) {
	const service = fakeVoices(how);
	const server = createServer((...all) => void service.listener(...all));
	await new Promise((done) => server.listen(0, "127.0.0.1", done));
	t.after(() => server.close());
	return { service, speaker: new Speaker({ root, ...NOWHERE, services: servicesAt(`http://127.0.0.1:${server.address().port}`) }) };
}

test("a key is known by how it begins, kept for its owner, and shown by its end alone", TIME, async (t) => {
	assert.deepEqual([GOOGLE_KEY, "AQ.made-up", ROUTER_KEY, "made-up"].map(serviceOf), ["google", "google", "openrouter", null]);
	const root = await tempRoot(t);
	const speaker = new Speaker({ root, ...NOWHERE });
	assert.equal((await speaker.state()).by, null);
	await assert.rejects(speaker.speak("So", {}, `${root}/a.wav`), /Nothing here can speak yet/);
	await assert.rejects(speaker.setKey("made-up"), /no key of Google or OpenRouter/);
	await assert.rejects(speaker.setKey("AIza with spaces"), /no key of/);
	await speaker.setKey(` ${GOOGLE_KEY}\n`);
	const file = `${root}/.keys/speech.key`;
	assert.equal(readFileSync(file, "utf8"), `${GOOGLE_KEY}\n`);
	if (process.platform !== "win32") assert.equal(statSync(file).mode & 0o777, 0o600);
	const state = await speaker.state();
	assert.deepEqual([state.by, state.hint, state.voices.length, state.style, state.speed], ["google", "1234", 12, true, false]);
	assert.ok(!JSON.stringify(state).includes(GOOGLE_KEY));
	// The next start has it still, and the program of one's own comes before it.
	assert.equal((await new Speaker({ root, ...NOWHERE }).state()).by, "google");
	assert.equal((await new Speaker({ root, ...NOWHERE, command: own("plain") }).state()).by, "command");
	await speaker.setKey("");
	assert.equal(existsSync(file), false);
	assert.deepEqual(ownVoice({ BOPENCUT_TTS: '"C:/my tools/say" --quiet' }), ["C:/my tools/say", "--quiet"]);
	assert.deepEqual(ownVoice({ BLOOD_TTS: "say", BOPENCUT_TTS: "other" }), ["say"]);
});

test("the newest model is taken, and what is no sound or no time is told from what is", TIME, () => {
	const names = ["a-3.1-flash-tts", "a-3.8-flash-tts", "a-3.8-flash-lite-tts", "a-3.10-x"];
	assert.equal(newest(names, [/^(?!.*lite).*-tts$/]), "a-3.8-flash-tts");
	assert.equal(newest(names, [/-stt$/, /lite/]), "a-3.8-flash-lite-tts");
	assert.equal(newest(names, [/-stt$/]), null);
	const wave = waveOf(Buffer.alloc(4800), { rate: 24000 });
	assert.equal(readWave(wave).seconds, 0.1);
	// One that was sent while it was made says it is as long as can be.
	const live = Buffer.from(wave);
	live.writeUInt32LE(0xffffffff, 40);
	assert.equal(readWave(live).seconds, 0.1);
	assert.equal(readWave(Buffer.from("not a sound at all, but a text that is long enough")), null);
	assert.deepEqual(wordsIn([{ text: " So ", start_offset: "0.100s", end_offset: "0.4s" }, { word: "this", start: 0.4, end: 9 }], 2), [["So", 0.1, 0.4], ["this", 0.4, 2]]);
	for (const bad of [null, [], [{ text: "so" }], [{ text: "so", start: 1, end: 0.5 }], [{ text: "a", start: 1, end: 1.2 }, { text: "b", start: 0.2, end: 0.4 }], [{ text: "so", start: 40, end: 41 }]]) assert.equal(wordsIn(bad, 2), null);
});

test("Google speaks a text, and its sound is heard for the words", TIME, async (t) => {
	const root = await tempRoot(t);
	const { service, speaker } = await speakerAt(t, root);
	await speaker.setKey("AIza-another");
	const why = await speaker.test().then(() => "", (error) => error.message);
	assert.match(why, /^Google does not take this key: API key not valid/);
	assert.ok(!why.includes("AIza-another"), why);
	await speaker.setKey(GOOGLE_KEY);
	await speaker.test();
	const to = `${root}/a.wav`;
	const got = await speaker.speak("Who wins this?", { voice: "puck", style: "excited, a little fast" }, to);
	assert.deepEqual(got, { seconds: 1.2, words: [["Who", 0, 0.3], ["wins", 0.4, 0.7], ["this?", 0.8, 1.1]] });
	assert.deepEqual([readWave(readFileSync(to)).rate, readWave(readFileSync(to)).seconds], [24000, 1.2]);
	const [said, heard] = service.calls.filter(({ body }) => body).map(({ body }) => body);
	assert.deepEqual([said.model, said.store, said.generation_config.speech_config, said.input[0].content[0].annotations], ["made-3.8-flash-tts", false, [{ voice: "Puck" }], [{ type: "speech_metadata", style: "excited, a little fast" }]]);
	assert.deepEqual([heard.model, heard.store, heard.generation_config.transcription_config.mode.timestamp_granularities], ["made-transcribe-1", false, ["word"]]);
	// Its list of models is asked for once.
	const lists = () => service.calls.filter(({ path }) => path.includes("pageSize=1000")).length;
	const before = lists();
	await speaker.speak("Again", {}, to);
	assert.equal(lists(), before);
	assert.deepEqual(service.calls.findLast(({ body }) => body?.generation_config.speech_config).body.generation_config.speech_config, [{ voice: VOICES[0] }]);
});

test("what goes wrong is said, and leaves no file; a voice without words is kept", TIME, async (t) => {
	const root = await tempRoot(t);
	const { speaker } = await speakerAt(t, root);
	await speaker.setKey(GOOGLE_KEY);
	const to = `${root}/b.wav`;
	for (const [text, how, why] of [
		["LIMIT", {}, /^Google has had enough for now. Try again in a while: Too many today\.$/],
		["NOTHING", {}, /Google sent no sound/],
		["So", { voice: "Nobody" }, /There is no voice "Nobody". Send one of: Kore, Puck/],
		["So", { speed: 1.5 }, /Say how fast in "style"/],
		["So ".repeat(2000), {}, /At most 5000 characters are spoken at once, and these are 6000/],
		["  ", {}, /"text" is missing/],
	]) {
		await assert.rejects(speaker.speak(text, how, to), (error) => error.name === "Refusal" && why.test(error.message), text);
		assert.equal(existsSync(to), false, text);
	}
	const deaf = await speaker.speak("So DEAF", {}, to);
	assert.deepEqual([deaf.words, existsSync(to)], [null, true]);
	assert.match(deaf.note, /When each word is said is not known: Google refused this \(503\): Too many listeners\./);
	const stopped = new AbortController();
	stopped.abort();
	await assert.rejects(speaker.speak("So", {}, `${root}/c.wav`, { signal: stopped.signal }), /It was stopped/);
	const away = new Speaker({ root, ...NOWHERE, services: servicesAt("http://127.0.0.1:9") });
	await assert.rejects(away.speak("So", {}, `${root}/c.wav`), /No answer from Google/);
});

test("OpenRouter speaks with the same voices, and hears with a model that tells times", TIME, async (t) => {
	const root = await tempRoot(t);
	const { service, speaker } = await speakerAt(t, root);
	await speaker.setKey(ROUTER_KEY);
	await speaker.test();
	const got = await speaker.speak("Halo semua", { voice: "Sulafat", style: "hangat" }, `${root}/a.wav`);
	assert.deepEqual(got, { seconds: 0.8, words: [["Halo", 0, 0.3], ["semua", 0.4, 0.7]] });
	const [said, heard] = service.calls.filter(({ body }) => body).map(({ body }) => body);
	assert.deepEqual(said, { model: "google/made-3.8-flash-tts", input: "Halo semua", voice: "Sulafat", instructions: "hangat", response_format: "wav" });
	assert.deepEqual([heard.model, heard.response_format, heard.timestamp_granularities], ["some/whisper-large-v3", "verbose_json", ["word"]]);
	await assert.rejects(speaker.speak("LIMIT", {}, `${root}/b.wav`), /There is no credit left at OpenRouter: Buy more\./);
	const named = new Speaker({ root, ...NOWHERE, voiceModel: "google/other", wordsModel: "some/ear", fetch: service.fetch, services: servicesAt("http://127.0.0.1:9") });
	await named.speak("Halo", {}, `${root}/a.wav`);
	assert.deepEqual(service.calls.slice(-2).map(({ body }) => body.model), ["google/other", "some/ear"]);
});

test("a program of the person's own speaks, with its voices and a speed when it has them", TIME, async (t) => {
	const root = await tempRoot(t);
	const calls = `${root}/calls.txt`;
	process.env.FAKE_TTS_CALLS = calls;
	t.after(() => delete process.env.FAKE_TTS_CALLS);
	const speaker = new Speaker({ root, ...NOWHERE, command: own("good") });
	const state = await speaker.state();
	assert.deepEqual([state.by, state.voices, state.speed, state.style], ["command", [{ id: "id-f1", name: "Sari" }, { id: "id-m1", name: "id-m1" }], true, false]);
	assert.deepEqual(await speaker.speak("Halo semua", { voice: "Sari", speed: 2 }, `${root}/a.wav`), { seconds: 0.5, words: [["Halo", 0, 0.2], ["semua", 0.25, 0.45]] });
	assert.deepEqual(readFileSync(calls, "utf8").trim().split("\n"), ["good --list-voices", "good --text-file --out --words --voice id-f1 --speed 2"]);
	await assert.rejects(speaker.speak("Halo", { style: "warm" }, `${root}/b.wav`), /takes no "style"/);
	await assert.rejects(speaker.speak("Halo", { speed: 3 }, `${root}/b.wav`), /"speed" is a number from 0.5 to 2/);
	// One that has no choice is never told of one.
	const plain = new Speaker({ root, ...NOWHERE, command: own("plain") });
	const got = await plain.speak("Halo semua", {}, `${root}/c.wav`);
	assert.deepEqual([got.seconds, got.words], [1, null]);
	assert.match(got.note, /told no words/);
	await assert.rejects(plain.speak("Halo", { voice: "Sari" }, `${root}/b.wav`), /has one voice/);
	assert.equal(readFileSync(calls, "utf8").trim().split("\n").at(-1), "plain --text-file --out --words");
	for (const [how, why] of [["fails", /failed: no room on the graphics card/], ["mute", /wrote no WAV file/]]) await assert.rejects(new Speaker({ root, ...NOWHERE, command: own(how) }).speak("Halo", {}, `${root}/b.wav`), why);
	await assert.rejects(new Speaker({ root, ...NOWHERE, command: own("slow"), patience: 700 }).speak("Halo", {}, `${root}/b.wav`), /No voice came within|took longer/);
	assert.equal(existsSync(`${root}/b.wav`), false);
});

test("a page asks who speaks, and keeps, tries and removes the key", TIME, async (t) => {
	const root = await tempRoot(t);
	const { speaker } = await speakerAt(t, root);
	const handle = speakHandler({ speaker });
	const server = createServer(async (request, response) => {
		if (!(await handle(request, response))) response.writeHead(404).end();
	});
	await new Promise((done) => server.listen(0, "127.0.0.1", done));
	t.after(() => server.close());
	const at = `http://127.0.0.1:${server.address().port}/speak`;
	const ask = async (message, headers = { origin: new URL(at).origin }) => {
		const response = await fetch(at, message ? { method: "POST", body: JSON.stringify(message), headers } : { headers });
		return [response.status, await response.json()];
	};
	assert.deepEqual((await ask())[1].by, null);
	assert.deepEqual((await ask({ key: "made-up" }))[0], 422);
	assert.deepEqual((await ask({ key: GOOGLE_KEY }, {}))[0], 403, "a program gives no key for the person");
	const [status, kept] = await ask({ key: GOOGLE_KEY });
	assert.deepEqual([status, kept.by, kept.hint], [200, "google", "1234"]);
	assert.ok(!JSON.stringify(kept).includes(GOOGLE_KEY));
	assert.equal((await ask({ test: true }))[0], 200);
	assert.equal((await ask({ key: "x" }, { origin: "http://elsewhere.example" }))[0], 403);
	assert.equal((await ask({ other: 1 }))[0], 400);
	assert.deepEqual((await ask({ key: "" }))[1].by, null);
	assert.equal((await ask({ test: true }))[1].why, "There is no key yet.");
	assert.equal((await fetch(`${at}/more`)).status, 404);
});

test("an agent has captions made while nobody has the editor open, once there is a key", HEARD, async (t) => {
	const root = await tempRoot(t);
	const service = fakeVoices();
	const speaker = new Speaker({ root, ...NOWHERE, fetch: service.fetch, services: servicesAt("http://127.0.0.1:9") });
	const rooms = makeRooms(root);
	const outside = new Outside({ root });
	const agents = new Agents({ rooms, outside, files: new Files({ root, outside, folders: [root] }), speaker });
	t.after(async () => {
		await agents.close();
		await rooms.close();
	});
	const ask = async (...ops) => {
		const got = await agents.tool("do", { ops });
		return got.text ?? got.why;
	};
	writeFileSync(`${root}/take.wav`, saidIn("one two three four five"));
	await ask({ do: "new", name: "Film", shape: "tall" }, { do: "media.add", path: `${root}/take.wav`, id: "take" }, { do: "place", media: "take", start: 0, id: "voice" });
	const [{ id: take }] = outside.kept("film", "media").files;
	const hear = { do: "text.hear" };
	const none = await ask(hear);
	assert.match(none, /nobody can listen here but the open editor.*media\.words.*"Setup".*Never ask for the key itself/);
	// A key that is taken back: it says so, and who can change it.
	await speaker.setWordsKey("gsk_made-up-other");
	assert.match(await ask(hear), /Groq does not take this key.*The person puts another one in under "Setup"/);
	assert.equal(outside.words("film", take), null);
	await speaker.setWordsKey(GROQ_KEY);
	const made = await ask(hear);
	assert.match(made, /text\.hear: ok/, made);
	assert.match(made, /Groq wrote down \d words/);
	assert.match(await ask({ do: "text.caption", clip: "voice" }), /text\.caption: ok captions=/);
	assert.deepEqual(outside.words("film", take).map(({ text }) => text).slice(0, 3), ["w1", "w2", "w3"]);
	// What was heard is not heard again.
	const asked = service.calls.filter(({ body }) => body).length;
	await ask(hear);
	assert.equal(service.calls.filter(({ body }) => body).length, asked);
});

test("an agent has words spoken and a text read aloud, whose words then have their times", WIRED, async (t) => {
	const root = await tempRoot(t);
	const service = fakeVoices();
	const speaker = new Speaker({ root, ...NOWHERE, fetch: service.fetch, services: servicesAt("http://127.0.0.1:9") });
	const rooms = makeRooms(root);
	const outside = new Outside({ root });
	const agents = new Agents({ rooms, outside, files: new Files({ root, outside, folders: [] }), speaker });
	t.after(async () => {
		await agents.close();
		await rooms.close();
	});
	const ask = async (...ops) => {
		const got = await agents.tool("do", { ops });
		return got.text ?? got.why;
	};
	await ask({ do: "new", name: "Film", shape: "tall" }, { do: "text.add", text: "Who wins this?", start: 1, duration: 3, id: "title" });
	assert.match(await ask({ do: "sound.speak", text: "So", at: 5 }), /Nothing here can speak yet/);
	await speaker.setKey(GOOGLE_KEY);
	assert.match(await ask({ do: "sound.speak", clip: "title", voice: "Nobody" }), /There is no voice "Nobody"/);
	const made = await ask({ do: "sound.speak", clip: "title", style: "excited" });
	assert.match(made, /sound\.speak: ok clips=\S+ media=\S+ seconds=1\.2 timed=title/, made);
	const film = async () => {
		assert.equal((await (await rooms.open("film")).flush()).ok, true);
		return JSON.parse(await fileText(root, "film")).scenes[0].tracks;
	};
	const { audio, overlay } = await film();
	const [voice] = audio.flatMap((track) => track.elements);
	const title = overlay.flatMap((track) => track.elements).find(({ id }) => id === "title");
	assert.deepEqual([audio.length, audio[0].name, voice.startTime, voice.duration], [1, "Narration", 120000, 144000]);
	const said = title.caption.words.map(({ text, start, end }) => [text, start, end]);
	assert.deepEqual(said, [["Who", 0, 0.3], ["wins", 0.4, 0.7], ["this?", 0.8, 1.1]], JSON.stringify(title));
	const { files } = outside.kept("film", "media");
	assert.deepEqual([files.length, files[0].name, files[0].duration, outside.words("film", voice.mediaId).length], [1, "Who wins this.wav", 1.2, 3]);
	// The same text once more is the same file, and the voice takes the place of the one that was there.
	const spoken = () => service.calls.filter(({ body }) => body?.generation_config?.speech_config).length;
	assert.equal(spoken(), 1);
	await ask({ do: "sound.speak", clip: "title", style: "excited" });
	assert.deepEqual([spoken(), (await film()).audio.flatMap((track) => track.elements).length], [1, 1]);
	// Typed words: only a file, then on the timeline. Several are one operation.
	assert.match(await ask({ do: "sound.speak", text: "Nobody saw that" }), /ok media=\S+ seconds=1\.2/);
	assert.equal((await film()).audio.flatMap((track) => track.elements).length, 1);
	assert.match(await ask({ do: "sound.speak", text: "Nobody saw that", at: 1.5 }), /ok clips=\S+/);
	assert.deepEqual((await film()).audio.map(({ name }) => name), ["Narration", "Narration 2"]);
	assert.match(await ask({ do: "sound.speak", text: "So DEAF", at: 9 }), /When each word is said is not known/);
	// A page has the same made for it, and one that is stopped leaves nothing.
	const { fields } = await agents.neededBy("film", "sound.speak", {}, { needs: ["voiced"], texts: [{ clip: "title", text: "Who wins this?" }], style: "excited" });
	assert.deepEqual([fields.voiced[0].media, fields.voiced[0].length, fields.voiced[0].words[0]], [voice.mediaId, 1.2, ["Who", 0, 0.3]]);
	await assert.rejects(agents.neededBy("film", "sound.speak", {}, { needs: ["voiced"], texts: [{ text: "So" }], stop: true }), ({ message, stopped }) => stopped === true && message === "This is not being worked on.");
	assert.deepEqual(readdirSync(outside.copies("film")).filter((name) => name.endsWith(".part")), []);
});

test("a service writes down what is said, with a key of its own", TIME, async (t) => {
	const root = await tempRoot(t);
	const { service, speaker } = await speakerAt(t, root, { busy: 2 });
	const none = { by: null, name: "", hint: "", from: "" };
	const sound = saidIn("so this is it");
	// A key for a voice alone sends no recording anywhere.
	await speaker.setKey(GOOGLE_KEY);
	assert.deepEqual(await speaker.wordsState(), none);
	await assert.rejects(speaker.hear(sound), /There is no key yet/);
	await speaker.setKey("");
	await assert.rejects(speaker.setKey(GROQ_KEY), /Groq has no voice/);
	await assert.rejects(speaker.setWordsKey("made-up"), /This is no key of Groq/);
	await speaker.setWordsKey(GROQ_KEY);
	assert.deepEqual(await speaker.wordsState(), { by: "groq", name: "Groq", hint: "5678", from: "here" });
	assert.equal((await speaker.state()).by, null);
	await speaker.test({ words: true });
	// It is busy twice, and asked again. What it made up stands apart, for the rules to tell.
	const { segments } = await speaker.hear(sound, { language: "id", names: " Ubud,  Sanur " });
	assert.deepEqual(segments, [
		{ nobody: 0.01, sure: -0.2, words: [["w1", 0, 0.3], ["w2", 0.4, 0.7], ["w3", 0.8, 1.1], ["w4", 1.2, 1.5]] },
		{ nobody: 0.9, sure: -1.4, words: [["Thanks", 1.6, 1.6]] },
	]);
	const asked = service.calls.filter(({ body }) => body);
	assert.deepEqual([asked.length, asked[2].body.model, asked[2].body.language, asked[2].body.prompt], [3, "whisper-large-v3", "id", "Ubud, Sanur"]);
	for (const [bad, how, why] of [[Buffer.from("no sound"), {}, /no WAV file/], [waveOf(Buffer.alloc(901 * 2000), { rate: 1000 }), {}, /At most 15 minutes/], [sound, { language: "Indonesian" }, /is a code/]]) await assert.rejects(speaker.hear(bad, how), why);
	// The other two do it with the key that speaks as well.
	for (const key of [GOOGLE_KEY, ROUTER_KEY]) {
		await speaker.setWordsKey(key);
		assert.ok((await speaker.state()).by);
		const wave = `${root}/so.wav`;
		await speaker.speak("So this", {}, wave);
		assert.deepEqual((await speaker.hear(readFileSync(wave))).segments, [{ nobody: 0, sure: 0, words: [["So", 0, 0.3], ["this", 0.4, 0.7]] }]);
	}
	await speaker.setWordsKey("");
	assert.deepEqual(await speaker.wordsState(), none);
	// Or the key lies in a file somewhere else.
	const file = `${root}/groq.key`;
	writeFileSync(file, `${GROQ_KEY}\n`);
	assert.deepEqual(await new Speaker({ root, ...NOWHERE, groqFile: file }).wordsState(), { by: "groq", name: "Groq", hint: "5678", from: "setting" });
});

test("a page sends a sound to be heard, and only its own pages may", TIME, async (t) => {
	const root = await tempRoot(t);
	const { speaker } = await speakerAt(t, root);
	const speak = speakHandler({ speaker });
	const server = createServer(async (request, response) => (await speak(request, response)) || response.writeHead(404).end());
	await new Promise((done) => server.listen(0, "127.0.0.1", done));
	t.after(() => server.close());
	const at = `http://127.0.0.1:${server.address().port}/speak`;
	const { serviceAt } = await import("../../web/speech/service.js");
	assert.equal(await serviceAt(at)(), null);
	const kept = await (await fetch(`${at}/words`, { method: "POST", headers: { origin: new URL(at).origin }, body: JSON.stringify({ key: GROQ_KEY }) })).json();
	assert.deepEqual(kept, { ok: true, by: "groq", name: "Groq", hint: "5678", from: "here" });
	assert.equal((await fetch(`${at}/words`, { method: "POST", body: '{"test":true}' })).status, 200);
	const service = await serviceAt(at)();
	assert.equal(service.name, "Groq");
	const segments = await service.hear(new Float32Array(32000).fill(0.4), { language: "id", names: "Ubud" });
	assert.deepEqual(segments[0].words[0], ["w1", 0, 0.3]);
	await assert.rejects(service.hear(new Float32Array(16000), { language: "?" }), /is a code/);
	assert.equal((await fetch(`${at}/hear`, { method: "POST", body: "x", headers: { origin: "http://elsewhere.example" } })).status, 403);
	assert.equal((await fetch(`${at}/hear`)).status, 405);
});
