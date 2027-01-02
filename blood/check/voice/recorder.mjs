// What the recorder does from one press to the next (web/voice/recorder.js), with a made-up microphone, server and clock.
//   node blood/check/voice/recorder.mjs

import { check, finish, noise } from "../sound/lib.mjs";
import { Keeper } from "../../web/voice/keep.js";
import { nameOf } from "../../web/voice/microphone.js";
import { Recorder, Refused } from "../../web/voice/recorder.js";
import { COUNT, Ring, SAMPLES } from "../../web/voice/tail.js";
import { Going } from "../../web/voice/still-there.js";

const RATE = 8000;
const same = (name, is, want) => check(name, JSON.stringify(is) === JSON.stringify(want), JSON.stringify(is)?.slice(0, 300));
const settle = async () => {
	for (let i = 0; i < 60; i++) await new Promise((done) => setImmediate(done));
};

/** A page with everything the recorder needs. `speak(seconds, level)` lets time go by with sound in the microphone. */
function bench({ keep = new Keeper({ store: null, locks: null }), ...more } = {}) {
	const log = [];
	const sleepers = [];
	const hiss = noise(1, 5);
	const b = { log, now: 5e11, mic: null, bin: [], place: { project: "p", scene: "s", at: 4 }, fails: {}, keep, refuses: {}, clips: new Map(), latency: 0, list: [{ id: "desk", name: "Desk" }, { id: "usb", name: "USB" }], ...more };
	const failing = (what) => {
		if (!b.fails[what]) return;
		b.fails[what]--;
		throw new TypeError("Failed to fetch");
	};
	const page = {
		place: () => b.place,
		play: async () => {
			log.push("play");
			failing("play");
			return { at: b.now + 100, latency: b.latency };
		},
		stop: async () => {
			log.push("stop");
			b.place = { ...b.place, plays: false };
		},
		mute: async (on) => log.push(on ? "mute" : "heard"),
		listen: async (from, to) => log.push(`listen ${from}-${Math.round(to * 10) / 10}`),
		seek: async (at) => {
			b.place = { ...b.place, at };
			log.push(`seek ${at}`);
		},
		send: async (project, { do: what, ...fields }) => {
			failing(what);
			if (b.refuses[what]) throw new Refused("No.");
			if (what === "sound.take_name") return { name: `Voice ${b.bin.length + 1}` };
			log.push(what);
			b.sent = fields;
			if (what === "sound.take") {
				failing("answer of the take");
				const { media, name, length, at } = fields;
				const clip = b.clips.has(fields.again) ? fields.again : `c-${media}`;
				const { takes = [] } = b.clips.get(clip) ?? {};
				if (!takes.some((one) => one.media === media)) b.clips.set(clip, { at, media, takes: [...takes, { media, name, length }] });
				return { clip };
			}
			if (what === "sound.choose_take") return void (b.clips.get(fields.clip).media = fields.take);
			if (what === "sound.tighten") return { end: 5.5 };
			if (what === "sound.take_files") return { takes: b.bin.map(({ id }) => ({ media: id, file: `${id}.wav` })), missing: [] };
		},
		files: async () => b.bin.map(({ id, name }) => ({ id, name })),
		upload: async (project, name, length, blob) => {
			failing("upload");
			const file = { id: `v${b.bin.length + 1}`, name, length, blob };
			b.bin.push(file);
			log.push(`upload ${name}`);
			failing("answer");
			return file;
		},
		read: async (project, id) => b.bin.find((file) => file.id === id).blob,
		download: async (name, blob) => log.push(`save ${name} ${blob.size}`),
		next: () => b.next ?? null,
		rejoin() {
			const { was = null } = b;
			b.was = null;
			return was;
		},
		settled: () => b.server?.() ?? true,
		holds: (scene, media) => [...b.clips.values()].some(({ takes }) => takes.some((one) => one.media === media)),
		voice(scene, clip) {
			const one = b.clips.get(clip);
			return one ? { lines: null, ...one, end: one.at + one.takes.find(({ media }) => media === one.media).length } : null;
		},
		back: () => log.push("back"),
	};
	const open = async (asked) => {
		if (b.told) throw Object.assign(new Error(), { told: b.told });
		// It takes a fifth of a second to open another one in the middle of a take, and its frames go on by the clock.
		b.frame = asked.after ? asked.after.piece.frame + (RATE / 1000) * (b.now + 200 - asked.after.piece.ms) : 0;
		if (asked.after) b.now += 200;
		b.zeros = 0;
		b.mic = { ...asked, open: true };
		log.push("mic on");
		return { rate: RATE, latency: 0, device: b.has ?? (asked.device || "desk"), name: "", tail: (frame) => (b.late ? { frame, ms: b.now, samples: b.late } : null), flush: async () => {}, close: async () => log.push("mic off") };
	};
	const wait = (ms) => new Promise((done) => sleepers.push({ at: b.now + ms, done }));
	b.speak = async (seconds, level = 0.1) => {
		b.zeros = 0;
		for (let i = 0; i < Math.round(seconds * 10); i++) {
			const samples = Int16Array.from({ length: RATE / 10 }, () => Math.max(-32767, Math.min(32767, hiss() * level * 32767)));
			b.mic?.heard({ frame: b.frame, ms: b.now, samples });
			b.frame += samples.length;
			b.now += 100;
			for (const one of sleepers.splice(0)) one.at <= b.now ? one.done() : sleepers.push(one);
			await settle();
		}
	};
	/** The microphone gives exact zeros, as long as it is not another one. */
	b.nothing = async (seconds) => {
		for (let i = 0; i < Math.round(seconds * 10); i++) {
			b.zeros += RATE / 10;
			b.mic?.heard({ frame: b.frame, ms: b.now, samples: new Int16Array(RATE / 10), zeros: b.zeros });
			b.frame += RATE / 10;
			b.now += 100;
			await settle();
		}
	};
	b.page = page;
	b.recorder = new Recorder(page, { keep, open, list: async () => b.list, watch: (changed) => (b.changed = changed), now: () => b.now, steady: () => b.now - (b.steady ?? 0), wait });
	b.press = async (what, value) => {
		const going = b.recorder.do({ do: what, value });
		await settle();
		return going;
	};
	/** A press that takes a while, as the countdown does. */
	b.push = async (what, value) => {
		void b.recorder.do({ do: what, value });
		await settle();
	};
	Object.defineProperty(b, "is", { get: () => `${b.recorder.state.phase} ${b.recorder.state.told}`.trim() });
	return b;
}
/** Records so many seconds without a countdown. */
async function take(b, seconds = 2, level = 0.1) {
	if (b.is !== "setup good") await b.press("open");
	await b.press("countIn", "0");
	await b.push("start");
	await b.speak(seconds, level);
	await b.press("stop");
}

{
	const b = bench();
	same("nothing happens by itself", [b.is, b.recorder.busy, b.log], ["idle", false, []]);
	await b.push("open");
	same("the microphone is on, and it asks for a word", [b.is, b.recorder.state.ready, b.recorder.state.devices.length, b.log], ["setup listening", true, 2, ["mic on"]]);
	await b.speak(1);
	same("it hears you", b.is, "setup good");
	await b.push("start");
	same("it counts down from three", [b.is, b.recorder.state.count], ["count", 3]);
	await b.speak(1);
	same("two", b.recorder.state.count, 2);
	await b.push("stop");
	same("stopped in the countdown: the microphone is off and nothing is kept", [b.is, b.log, (await b.keep.left("p")).length], ["idle", ["mic on", "mic off"], 0]);
	await b.speak(3);
	same("and the countdown doesn't go on", b.is, "idle");
	await b.push("open");
	await b.push("start");
	await b.speak(3);
	check("after it the film plays, silent", b.recorder.state.phase === "recording" && b.log.slice(-2).join() === "mute,play", b.is);
	await b.speak(3.1);
	same("so many seconds", [b.recorder.state.seconds, b.recorder.busy], [3, true]);
	await b.push("stop");
	same("a second press ends it, and it is a file and then a clip at once", [b.is, b.recorder.busy, b.log.slice(-5)], ["review", false, ["stop", "mic off", "heard", "upload Voice 1.wav", "sound.take"]]);
	const { media, name, length, at, scene, person } = b.sent;
	same("with what the project needs", [media, name, Math.round(length * 10) / 10, at, scene, person, "again" in b.sent], ["v1", "Voice 1", 3, 4, "s", true, false]);
	same("the file is as long", b.bin[0].blob.size, 44 + 2 * Math.round(length * RATE));
	same("this browser forgot it", (await b.keep.left("p")).length, 0);
	await b.press("keep");
	same("nothing more is done when it is the one, and the film stands at its end", [b.is, b.log.slice(-2)], ["idle", ["sound.take", "seek 7"]]);
}
{
	const b = bench();
	b.place.plays = true;
	await b.push("open");
	await b.press("countIn", "1");
	await b.push("start");
	same("a film that plays stops for the countdown, which can be a single second", [b.log.at(-1), b.is, b.recorder.state.count], ["stop", "count", 1]);
	b.place.plays = false;
	await b.speak(2);
	await b.press("stop");
	await b.press("listen");
	check("a take can be heard, from where it lies to its end", /^listen 4-4\.[89]$/.test(b.log.at(-1)) && b.is === "review", b.log.at(-1));
}
{
	const b = bench();
	await take(b);
	await b.press("keep");
	b.place.at = 30;
	void b.recorder.do({ do: "redo", value: "c-v1", ticks: 4 * 120_000 });
	await settle();
	same("a line from earlier is said again at once, where it is", [b.recorder.state.phase, b.place.at], ["recording", 4]);
	await b.speak(1);
	await b.press("over");
	await b.speak(2);
	await b.press("now");
	same("and goes in place of all that is left of it", [b.is, b.sent.again, b.sent.instead, b.sent.at], ["review", "c-v1", true, 4]);
	await b.press("onward");
	await b.push("now");
	await b.speak(1);
	await b.press("now");
	same("the next one is a take of its own", ["again" in b.sent, "instead" in b.sent], [false, false]);
}
{
	const b = bench({ told: "denied" });
	await b.push("open");
	b.told = "";
	b.changed();
	await settle();
	same("a microphone that may be used after all opens by itself", [b.is, b.recorder.state.ready], ["setup listening", true]);
	b.list = [...b.list, { id: "head", name: "Headset" }];
	b.changed();
	await settle();
	same("one that is plugged in is in the list, and the one that is open stays", [b.recorder.state.devices.length, b.log], [3, ["mic on"]]);
	b.has = "desk";
	await b.press("device", "away");
	b.changed();
	await settle();
	same("one that was chosen and is still away changes nothing", b.log, ["mic on", "mic off", "mic on"]);
	b.list = [...b.list, { id: "away", name: "Away" }];
	delete b.has;
	b.changed();
	await settle();
	same("and is taken when it is back", [b.recorder.state.device, b.is, b.log.slice(3)], ["away", "setup listening", ["mic off", "mic on"]]);
	b.has = "desk";
	await b.press("device", "usb");
	const opened = b.log.length;
	for (let i = 0; i < 3; i++) {
		b.changed();
		await settle();
	}
	same("one that is in the list and does not open is not opened again and again", b.log.length, opened);
	delete b.has;
	await b.press("countIn", "0");
	await b.push("start");
	await b.speak(1);
	const before = b.log.length;
	b.changed();
	await settle();
	same("nothing of that touches a take", [b.recorder.state.phase, b.log.length], ["recording", before]);
}
{
	const b = bench({ told: "denied" });
	await b.push("now");
	same("a microphone that may not be used is asked for", b.is, "setup denied");
	b.told = "";
	await b.press("countIn", "0");
	await b.push("now");
	same("and the same button tries again, and records", b.recorder.state.phase, "recording");
}
{
	const b = bench({ latency: 0.3 });
	await take(b);
	await b.press("keep");
	// The film was heard 0.1 + 0.3 seconds after the start.
	same("what was heard before the film is cut", Math.round(b.sent.length * 100) / 100, 1.6);
}
{
	const b = bench();
	await take(b);
	await b.push("next");
	same("keep and next: the playhead is at its end, and it records", [b.log.slice(-3), b.place.at, b.is], [["mic on", "mute", "play"], 5.9, "recording listening"]);
	await b.speak(2);
	await b.press("stop");
	await b.push("again");
	same("once more: the last one stays, the playhead is where it began", [b.log.slice(-5), b.sent.at], [["seek 5.9", "mic on", "seek 5.9", "mute", "play"], 5.9]);
	await b.speak(2);
	await b.press("stop");
	await b.press("keep");
	same("and it is another take of that clip", [b.sent.again, b.sent.at], ["c-v2", 5.9]);
	await b.press("again", "c-v1");
	await b.speak(0.5);
	await take(b);
	await b.press("keep");
	same("the same from a clip", b.sent.again, "c-v1");
	// The playhead is somewhere else by now.
	await b.recorder.do({ do: "again", value: "c-v1", ticks: 240_000 });
	await b.speak(0.5);
	await take(b);
	await b.press("keep");
	same("from where the clip begins", [b.sent.again, b.sent.at, b.log.includes("seek 2")], ["c-v1", 2, true]);
}
{
	// Takes of one line are compared before one of them is the one.
	const b = bench();
	const said = [];
	b.page.say = (text) => said.push(text);
	await take(b);
	same("one take", [b.recorder.state.take, b.recorder.state.takes], [1, 1]);
	await b.push("again");
	await b.speak(3);
	await b.press("stop");
	same("said again, there are two and the new one plays", [b.is, b.recorder.state.take, b.recorder.state.takes, b.sent.again], ["review", 2, 2, "c-v1"]);
	await b.press("swap", 1);
	same("the first one plays", [b.is, b.recorder.state.take, b.log.at(-1), b.sent.clip, b.sent.take], ["review", 1, "sound.choose_take", "c-v1", "v1"]);
	const calls = b.log.length;
	await b.press("swap", 1);
	await b.press("swap", 3);
	same("a press on that one or on none is nothing", b.log.length, calls);
	b.refuses["sound.choose_take"] = true;
	await b.press("swap", 2);
	same("where the project says no the other one stays, and a person is told", [b.is, b.recorder.state.take, said], ["review", 1, ["No."]]);
	b.refuses = {};
	await b.press("countIn", "3");
	await b.push("again");
	await b.speak(1);
	same("a third one is counted in", b.recorder.state.phase, "count");
	await b.press("stop");
	same("stopped in the countdown the takes are there as before", [b.is, b.recorder.state.take, b.recorder.state.takes], ["review", 1, 2]);
	await b.press("countIn", "0");
	await b.push("again");
	await b.speak(2, 0);
	await b.press("stop");
	same("a silent one is not among them", b.is, "recovery take-silent");
	await b.press("discard");
	same("and is thrown away alone", [b.is, b.recorder.state.takes, (await b.keep.left("p")).length], ["review", 2, 0]);
	await b.press("onward");
	same("the end is that of the take that plays", [b.is, b.log.at(-1)], ["idle", "seek 5.9"]);

	await take(b);
	b.place = { ...b.place, project: "q" };
	await b.recorder.look();
	same("another project has no takes to compare", b.is, "idle");
}
{
	const b = bench();
	await take(b);
	await b.push("again");
	await b.speak(2);
	const send = b.page.send;
	b.page.send = (project, fields) => (fields.again ? Promise.reject(new Refused("No such clip.")) : send(project, fields));
	await b.press("stop");
	same("a take of a clip that is gone gets one of its own", [b.is, "again" in b.sent, b.recorder.state.takes], ["review", false, 1]);
}
{
	const b = bench();
	await b.press("open");
	await b.press("countIn", "0");
	await b.push("start");
	await b.speak(1);
	await b.speak(1.5, 0.0001);
	await b.speak(1);
	await b.press("stop");
	check("it offers to tighten, and doesn't by itself", b.recorder.state.saves > 1 && b.recorder.state.tighten === false, JSON.stringify(b.recorder.state));
	await b.press("tighten");
	await b.press("keep");
	same("tightened, only as nobody changed it, and the film stands at the new end", [b.log.slice(-2), b.sent.whole, b.sent.at, b.sent.plays, b.sent.pauses.length > 0], [["sound.tighten", "seek 5.5"], true, 4, "v1", true]);
}
{
	const b = bench({ fails: { "sound.tighten": 1 } });
	await b.press("open");
	await b.press("countIn", "0");
	await b.push("start");
	await b.speak(1);
	await b.speak(1.5, 0.0001);
	await b.speak(1);
	await b.press("stop");
	if (!b.recorder.state.tighten) await b.press("tighten");
	same("while the server is away the pauses stay, and it says so", [await b.press("onward"), b.is], [false, "review tighten"]);
	same("the same press does it later", [await b.press("onward"), b.is, b.log.at(-1)], [true, "idle", "seek 5.5"]);
}
{
	const b = bench();
	let told = 0;
	b.page.waits = () => told++;
	await b.press("open");
	await b.press("countIn", "0");
	await b.push("start");
	await b.speak(2);
	b.place = { ...b.place, project: "q" };
	await b.press("stop");
	same("another project takes no take, and can record", [b.is, b.recorder.busy, b.bin.length, told], ["idle", false, 0, 1]);
	b.place = { ...b.place, project: "p" };
	await b.recorder.look();
	same("in its own project it is found again", b.is, "recovery before");
	b.place = { ...b.place, project: "q" };
	await b.recorder.look();
	same("and leaves with it", [b.is, (await b.keep.left("p")).length], ["idle", 1]);
}
{
	const b = bench();
	await take(b, 2, 0);
	same("a silent take can't be kept", [b.is, b.recorder.state.retry], ["recovery take-silent", false]);
	await b.press("retry");
	await b.press("discard");
	same("only thrown away", [b.is, b.bin.length, (await b.keep.left("p")).length], ["idle", 0, 0]);
	await take(b, 0.1);
	same("a press by mistake is nothing", b.is, "idle");
	await take(b, 2, 0);
	await b.push("anew");
	same("or said again at once, in the same place", [b.recorder.state.phase, b.place.at, b.bin.length, (await b.keep.left("p")).length], ["recording", 4, 0, 1]);
	await b.speak(2);
	await b.press("stop");
	await b.press("keep");
	void b.recorder.do({ do: "redo", value: "c-v1", ticks: 4 * 120_000 });
	await b.speak(2, 0);
	await b.press("stop");
	await b.push("anew");
	await b.speak(2);
	await b.press("stop");
	same("also of a line that is there already", [b.is, b.sent.again, b.sent.instead, b.sent.at], ["review", "c-v1", true, 4]);
}
{
	const b = bench({ fails: { upload: 1 } });
	await take(b);
	same("the server is away", [b.is, b.recorder.state.retry, b.recorder.busy], ["recovery away", true, true]);
	await b.press("file");
	check("it can be saved as a file", b.log.at(-1).startsWith("save Voice 1.wav "), b.log.at(-1));
	await b.speak(5.1);
	same("and goes there by itself", [b.is, b.log.at(-1), b.bin.length], ["review", "sound.take", 1]);
}
{
	const b = bench({ fails: { answer: 1, "answer of the take": 1 } });
	await take(b);
	await b.press("retry");
	await b.press("retry");
	same("an answer that got lost makes no second file", [b.is, b.bin.length, b.log.filter((one) => one === "sound.take").length], ["review", 1, 2]);
}
{
	const b = bench({ refuses: { "sound.take": true } });
	await take(b);
	same("the project says no", [b.is, b.recorder.state.retry], ["recovery failed", true]);
	b.refuses = {};
	await b.press("retry");
	same("until it doesn't", b.is, "review");
}
for (const [why, end, told] of [["unplugged", (b) => b.mic.ended(), "review unplugged"], ["the panel closes", (b) => b.press("close"), "review"], ["the film stops", (b) => b.recorder.stop(), "review"]]) {
	const b = bench();
	await b.press("open");
	await b.press("countIn", "0");
	await b.push("start");
	await b.speak(1.5);
	await end(b);
	await settle();
	same(`${why}: what was said is kept`, b.is, told);
}
{
	// A laptop sleeps for an hour in the middle of a take, or somebody sets its clock.
	const b = bench({ steady: 0 });
	await b.press("open");
	await b.press("countIn", "0");
	await b.push("start");
	await b.speak(2);
	// A piece that was begun before it slept comes when it wakes.
	const began = b.now;
	b.now += 3_600_000;
	b.mic.heard({ frame: b.frame, ms: began, samples: new Int16Array(RATE / 10) });
	b.frame += RATE / 10;
	b.now += 100;
	await b.speak(1);
	await settle();
	same("asleep: what was said before is the take, without an hour of silence", [b.is, Math.round(b.sent.length)], ["review slept", 2]);
	await b.press("keep");
	for (const by of [3_600_000, -3_600_000]) {
		await b.push("now");
		await b.speak(1);
		b.now += by;
		b.steady += by;
		await b.speak(1);
		const { seconds } = b.recorder.state;
		await b.press("now");
		same(`the clock is set by ${by / 3_600_000} h: the take goes on`, [seconds, b.is, Math.round(b.sent.length * 10) / 10], [1, "review", 1.9]);
		await b.press("keep");
	}
}
{
	const b = bench();
	const { upload } = b.page;
	b.page.upload = async () => { throw Object.assign(new Error("Disk penuh."), { english: "The disk is full." }); };
	await take(b);
	same("a full disk is told, and not a server that is away", [b.is, b.recorder.busy], ["recovery full", true]);
	b.page.upload = upload;
	await b.speak(5.1);
	same("with room it goes there by itself", [b.is, b.bin.length], ["review", 1]);
}
{
	// A page that died left a take, and the browser can't read its pieces at once.
	const first = bench();
	await first.press("open");
	await first.press("countIn", "0");
	await first.push("start");
	await first.speak(2);
	const { keep } = first;
	const read = keep.read.bind(keep);
	keep.read = async () => {
		throw new Error("The store can't be read.");
	};
	const second = bench({ keep });
	await second.recorder.look();
	same("a take that can't be read now is not thrown away", [second.is, (await keep.left("p")).length], ["idle", 1]);
	keep.read = read;
	await second.recorder.look();
	same("and is there the next time", second.is, "recovery before");
	const broken = { open: () => { const asked = {}; queueMicrotask(() => { asked.result = { transaction() { throw new Error("no"); } }; asked.onsuccess(); }); return asked; } };
	const other = new Keeper({ store: broken, locks: null });
	same("a store that fails says so, and not that there is nothing", await other.read("x").then((all) => all.length, () => "failed"), "failed");
}
{
	// The page is closed in the middle of a word, and was too busy for what came last.
	const disk = { takes: new Map(), pieces: new Map() };
	globalThis.IDBKeyRange = { bound: (from, to) => ({ has: ([take, n]) => take === from[0] && n >= from[1] && n <= to[1] }) };
	let most = 0;
	/** What holds up a deletion, as a disk that is slow. */
	let waits = null;
	const asked = (result) => {
		const one = { result };
		queueMicrotask(() => one.onsuccess?.());
		return one;
	};
	const store = {
		open: () =>
			asked({
				transaction() {
					const all = {
						objectStore: (name) => ({
							put: (value) => void disk[name].set(name === "takes" ? value.id : `${value.take} ${value.n}`, value),
							getAll(range, count = Infinity) {
								const some = [...disk[name].values()].filter((value) => !range || range.has([value.take, value.n])).slice(0, count);
								most = Math.max(most, some.length);
								return asked(some);
							},
							delete: (key) => [...disk[name]].forEach(([name_, value]) => (typeof key === "string" ? name_ === key : key.has([value.take, value.n])) && disk[name].delete(name_)),
						}),
					};
					(waits ?? Promise.resolve()).then(() => all.oncomplete?.());
					return all;
				},
			}),
	};
	const written = new Map();
	const quick = { get length() { return written.size; }, key: (i) => [...written.keys()][i], getItem: (name) => written.get(name) ?? null, setItem: (name, text) => void written.set(name, text), removeItem: (name) => void written.delete(name) };
	const first = bench({ keep: new Keeper({ store, locks: null, quick }) });
	await first.press("open");
	await first.press("countIn", "0");
	await first.push("start");
	await first.speak(2);
	// 1.4 seconds more were said, and the page has heard nothing of them.
	first.late = Int16Array.from({ length: 1.4 * RATE }, (_, i) => 8000 * Math.sin(i / 3));
	first.recorder.goes();
	check("the end is written at once", written.size === 1, `${written.size}`);
	const second = bench({ keep: new Keeper({ store, locks: null, quick }) });
	await second.recorder.look();
	same("opened again the take is there", second.is, "recovery before");
	await second.press("discard");
	same("thrown away it lies aside, its end too, and the quick place is free", [second.is, written.size, disk.takes.size], ["idle", 0, 1]);
	const [away] = await second.recorder.aside();
	check("it comes back", await second.recorder.putBack(away.id));
	same("and is asked about again", second.is, "recovery before");
	await second.press("retry");
	same("with its end", Math.round(second.sent.length * 10) / 10, 3.3);
	same("and then nothing of it stays", [written.size, disk.takes.size, disk.pieces.size], [0, 0, 0]);

	// The thread that stores beside the page had those 1.4 seconds too, cut in other places: each moment is there once.
	const both = bench({ keep: new Keeper({ store, locks: null, quick }) });
	await both.press("open");
	await both.press("countIn", "0");
	await both.push("start");
	await both.speak(2);
	const [[id]] = disk.takes;
	both.late = first.late;
	for (let n = 0; n < 13; n++) disk.pieces.set(`beside ${n}`, { take: id, n: both.frame + n * 800, frame: both.frame + n * 800, ms: both.now + n * 100, samples: first.late.slice(n * 800, n * 800 + 800) });
	both.recorder.goes();
	const after = bench({ keep: new Keeper({ store, locks: null, quick }) });
	await after.recorder.look();
	await after.press("retry");
	same("what two threads stored of the same moment is there once", Math.round(after.sent.length * 10) / 10, 3.3);

	// The browser was ended hard: the end of the take is only in the file that a thread of its own wrote.
	const hard = bench({ keep: new Keeper({ store, locks: null, quick }) });
	await hard.press("open");
	await hard.press("countIn", "0");
	await hard.push("start");
	await hard.speak(2);
	const memory = new ArrayBuffer(SAMPLES + 20 * RATE * 2);
	new Int32Array(memory, COUNT, 2)[1] = RATE;
	const ring = new Ring(memory);
	first.late.forEach((sample, n) => ring.write(hard.frame, n, sample));
	ring.done(hard.frame, first.late.length, hard.now);
	const files = new Map([[[...disk.takes.keys()][0], memory]]);
	const folder = {
		getFileHandle: async (name) => ({ getFile: async () => ({ arrayBuffer: async () => files.get(name) ?? Promise.reject(Error("There is none.")) }) }),
		removeEntry: async (name) => void files.delete(name),
	};
	const browser = Object.getOwnPropertyDescriptor(globalThis, "navigator");
	Object.defineProperty(globalThis, "navigator", { configurable: true, value: { storage: { getDirectory: async () => ({ getDirectoryHandle: async () => folder }) } } });
	const next = bench({ keep: new Keeper({ store, locks: null, quick }) });
	await next.recorder.look();
	await next.press("discard");
	same("thrown away after that, the end is in the store and the file is gone", [next.is, files.size, disk.takes.size], ["idle", 0, 1]);
	const [thrown] = await next.recorder.aside();
	await next.recorder.putBack(thrown.id);
	await next.recorder.end(thrown.id);
	same("one that is back is not ended by a list that is older", [next.is, disk.takes.size], ["recovery before", 1]);
	await next.press("retry");
	same("and it is as long as it was", Math.round(next.sent.length * 10) / 10, 3.3);
	if (browser) Object.defineProperty(globalThis, "navigator", browser);
	else delete globalThis.navigator;

	// Said again because it could not be saved: what was said before lies aside too.
	const anew = bench({ keep: new Keeper({ store, locks: null, quick }), fails: { upload: 1 } });
	await take(anew);
	await anew.push("anew");
	same("said again, the one before lies aside", [anew.recorder.state.phase, (await anew.recorder.aside()).length], ["recording", 1]);
	await anew.speak(1);
	await anew.press("stop");
	await anew.press("keep");
	for (const { id } of await anew.recorder.aside()) await anew.recorder.end(id);
	same("and goes when it is cleared", [disk.takes.size, disk.pieces.size], [0, 0]);

	// The page went before the store had the last lines of a whole script.
	disk.takes.set("all", { id: "all", project: "whole", started: 1, whole: true, play: 5, marks: [{ code: "A01", ms: 5 }] });
	quick.setItem("bopcut-voice:end:all", JSON.stringify({ take: { id: "all", project: "whole", started: 1, whole: true, play: 5, marks: [{ code: "A01", ms: 5 }, { code: "A02", ms: 900 }] }, pieces: [] }));
	const [all] = await new Keeper({ store, locks: null, quick }).left("whole");
	same("the last line that came up is known too", all.marks.length, 2);
	await new Keeper({ store, locks: null, quick }).drop("all");

	// So long that memory lets go of its later parts, which are in the store.
	const hour = new Keeper({ store, locks: null, quick });
	for (const frame of [0, 160e6, 170e6]) await hour.add("hour", { frame, ms: frame / 48, samples: new Int16Array(4800) });
	same("a take of an hour keeps its end", (await hour.read("hour", { rate: 48000 })).map(({ frame }) => frame), [0, 160e6, 170e6]);

	// A take waits for its project, and the microphone is opened for another one: its frames begin anew.
	disk.pieces.clear();
	Object.assign(globalThis, { indexedDB: store, onmessage: null, postMessage() {} });
	await import("../../web/voice/keep-worker.js");
	const tells = (data) => globalThis.onmessage({ data });
	const line = () => ({ isShut: false, close() { this.isShut = true; } });
	const [old, now] = [line(), line()];
	const says = (to, samples) => to.onmessage({ data: { frame: 0, ms: Date.now(), samples: new Int16Array(samples), isWhole: true } });
	tells({ line: old });
	tells({ begin: "waits", rate: RATE, started: Date.now() - 50 });
	says(old, 800);
	await settle();
	tells({ line: now });
	says(now, 1);
	await settle();
	same("another microphone writes nothing into the take before", [disk.pieces.get("waits 0")?.samples.length, disk.pieces.size, old.isShut], [800, 1, true]);
	tells({ begin: "next", rate: RATE, started: Date.now() - 50 });
	await settle();
	same("and is the next one's from its beginning on", disk.pieces.get("next 0")?.samples.length, 1);
	for (const name of ["indexedDB", "onmessage", "postMessage"]) delete globalThis[name];
	disk.pieces.clear();

	// Half an hour and more: it is read in parts, each of which has its own time.
	for (let n = 0; n < 1501; n++) disk.pieces.set(`long ${n}`, { take: "long", n, frame: n * 800, ms: n * 100, samples: new Int16Array(800) });
	const long = new Keeper({ store, locks: null, quick });
	most = 0;
	const pieces = await long.read("long");
	same("a long take is whole, and read in parts", [pieces.length, pieces.at(-1).frame, most], [1501, 1_200_000, 600]);

	// A deletion that is done only after nobody waits for it any more.
	quick.setItem("bopcut-voice:end:late", JSON.stringify({ take: { id: "late", project: "p" }, pieces: [] }));
	let ends;
	waits = new Promise((done) => (ends = done));
	const real = globalThis.setTimeout;
	globalThis.setTimeout = (does, ms, ...more) => real(does, Math.min(ms, 20), ...more);
	await long.drop("late");
	globalThis.setTimeout = real;
	same("a slow deletion is not waited for", written.size, 1);
	ends();
	await settle();
	same("and its end goes with it", written.size, 0);
}
{
	const b = bench({ told: "busy" });
	await b.push("open");
	same("one that is busy leaves the others", [b.is, b.recorder.state.ready, b.recorder.state.devices.length], ["setup busy", false, 2]);
	b.told = "";
	await b.push("device", "usb");
	same("another one", [b.is, b.recorder.state.device], ["setup listening", "usb"]);
	await b.push("close");
	same("off again", [b.is, b.log.at(-1)], ["idle", "mic off"]);
}
{
	const b = bench({ fails: { play: 1 } });
	await take(b);
	same("a film that doesn't play stops no voice", b.is, "review");
}
{
	// The page dies while somebody speaks: what is left is what the browser kept.
	const first = bench();
	await first.press("open");
	await first.press("countIn", "0");
	await first.push("start");
	await first.speak(2);
	const second = bench({ keep: first.keep });
	await second.recorder.look();
	same("a new page finds it", second.is, "recovery before");
	await second.press("retry");
	same("and saves it where it was said", [second.is, second.sent.at, Math.round(second.sent.length * 10) / 10], ["review", 4, 1.9]);
	const other = bench({ keep: first.keep, place: { project: "q", scene: "s", at: 0 } });
	await other.recorder.look();
	same("another project doesn't", other.is, "idle");
}
{
	// The one button of the script: it records, ends the take, and keeps it with the playhead at its end.
	const b = bench();
	const heard = [];
	b.page.heard = (peak) => heard.push(peak);
	await b.press("open");
	await b.press("countIn", "0");
	await b.press("close");
	await b.push("now");
	await b.speak(2);
	same("one button records at once", b.recorder.state.phase, "recording");
	check("and how loud it is goes to the page", heard.length > 10 && Math.max(...heard) > 0.05 && Math.max(...heard) <= 1, Math.max(...heard));
	await b.press("now");
	same("it ends the take", b.is, "review");
	await b.press("onward");
	same("onward keeps it, and waits at its end with the microphone off", [b.is, b.place.at, b.log.at(-1)], ["idle", 5.9, "seek 5.9"]);
	{
		await b.push("now");
		await b.speak(1);
		await b.press("now");
		// The next take can only begin where the playhead was told to go.
		const phases = [];
		b.page.changed = () => phases.push(b.recorder.state.phase);
		const seek = b.page.seek;
		b.page.seek = async (...to) => (phases.push("seek"), seek(...to));
		await b.recorder.do({ do: "onward", ticks: 2 * 120_000 });
		Object.assign(b.page, { seek });
		same("the playhead is there before the button records again", [phases.join(" "), b.place.at], ["saving seek idle", 2]);
	}
	await b.press("open");
	await b.press("muted");
	same("the film may be heard", b.recorder.state.muted, false);
	b.log.length = 0;
	await b.push("start");
	same("then it is", b.log.includes("mute"), false);
}
{
	const b = bench();
	await take(b);
	await b.press("keep");
	// A line from earlier is said again, by the button of the script or by the one in the window of the takes.
	for (const [what, was] of [["keep", 12], ["onward", 13]]) {
		await take(b);
		b.was = was;
		await b.press(what);
		same(`${what}: the film goes back to where the person was`, [b.is, b.log.at(-1), b.was], ["idle", `seek ${was}`, null]);
	}
	await take(b);
	await b.press("keep");
	same("once, and then to the end of the take", b.log.at(-1), "seek 14.9");
	await b.press("files");
	check("all takes in one zip", b.log.at(-1).startsWith("save takes.zip "), b.log.at(-1));
}
{
	const b = bench();
	const calls = [];
	Object.assign(b.page, { began: () => calls.push("began"), over: () => calls.push("over"), other: (name) => calls.push(`other ${name}`) });
	b.place = { ...b.place, lines: { first: "A03", last: "A03" } };
	await b.press("open");
	same("the open microphone has its name", [b.recorder.state.mic, calls], ["Desk", []]);
	await b.press("countIn", "0");
	await b.press("over");
	same("nothing starts over before there is a take", b.is, "setup good".replace("good", b.recorder.state.told));
	await b.push("start");
	await b.speak(3);
	const first = b.mic;
	b.place = { ...b.place, at: 7, lines: { first: "A05", last: "A05" } };
	b.log.length = 0;
	await b.press("over");
	same("a misread take goes back to where it began, and the film plays", [b.recorder.state.phase, b.recorder.goesBack, b.recorder.seconds, b.place.at, calls, b.log], ["recording", false, 0, 4, ["began", "over"], ["stop", "seek 4", "play"]]);
	check("with the same microphone, still open", b.mic === first);
	b.place = { ...b.place, lines: { first: "A04", last: "A04" } };
	await b.speak(1);
	await b.press("stop");
	await b.press("keep");
	same("only what was said since then is kept, at the place of the take", [b.bin.length, Math.round(b.bin[0].length * 10) / 10, b.sent.at], [1, 0.9, 4]);
	same("nothing is left over of what went before", await b.keep.left("p"), []);

	await b.press("open");
	await b.push("start");
	await b.speak(1);
	let back;
	b.page.seek = () => new Promise((done) => (back = done));
	await b.push("over");
	same("on the way back it is no film that somebody stopped", [b.recorder.goesBack, b.recorder.state.phase], [true, "recording"]);
	await b.push("over");
	await b.press("stop");
	b.log.length = 0;
	back();
	await settle();
	same("ended on the way back there is no take, and the microphone is off", [b.is, b.log, b.recorder.busy, await b.keep.left("p")], ["idle", ["mic off", "heard"], false, []]);
}
{
	// A take is listened to, and the film runs on while the next thing is asked for.
	const b = bench();
	await take(b);
	b.place = { ...b.place, plays: true, at: 5.2 };
	await b.push("again");
	await b.speak(3);
	await b.press("stop");
	same("said again while the last one plays, it lies where that one does", [b.sent.again, b.sent.at, b.recorder.state.takes, b.clips.size], ["c-v1", 4, 2, 1]);
	b.place = { ...b.place, plays: true, at: 5.2 };
	b.log.length = 0;
	await b.press("onward");
	same("and kept while it plays, the film stops first and stands at its end", [b.log, b.place.at], [["stop", "seek 6.9"], 6.9]);
}
{
	// An undo while takes are compared, and then the button that keeps one.
	const b = bench();
	await take(b);
	await b.push("again");
	await b.speak(4);
	await b.press("stop");
	const clip = b.clips.get("c-v1");
	b.clips.set("c-v1", { ...clip, media: "v1", takes: clip.takes.slice(0, 1) });
	let drawn = 0;
	b.page.changed = () => drawn++;
	b.recorder.follow();
	same("the window has the one that is left", [drawn > 0, b.recorder.state.take, b.recorder.state.takes], [true, 1, 1]);
	b.log.length = 0;
	same("and that one is kept, with its own end", [await b.press("onward"), b.log], [true, ["seek 5.9"]]);
}
{
	// Another line of the script is chosen before the take begins.
	const b = bench();
	const lines = (code, line) => (b.place = { ...b.place, line, lines: { first: code, last: code } });
	const names = [];
	const send = b.page.send;
	b.page.send = (project, message) => {
		if (message.do === "sound.take_name") names.push(`${message.first ?? ""}-${message.last ?? ""}`);
		return send(project, message);
	};
	await b.press("open");
	await b.press("countIn", "0");
	await b.press("close");
	const record = async () => {
		await b.speak(1);
		await b.press("now");
		await b.press("onward");
	};
	lines("A04", 3);
	await b.push("now");
	await record();
	b.clips.get("c-v1").lines = { first: "A04", last: "A04" };
	await b.press("countIn", "3");
	void b.recorder.do({ do: "redo", value: "c-v1", ticks: 4 * 120_000 });
	await b.speak(1.5);
	lines("A06", 5);
	b.next = 4.9;
	await b.push("line");
	await b.speak(3);
	same("the take is about the line that is shown, and in the place of that one", [b.recorder.state.phase, b.place.at], ["recording", 4.9]);
	await record();
	same("so no other line is replaced, and those after it make room", ["again" in b.sent, b.sent.between, b.sent.at, names.at(-1), b.clips.get("c-v1").takes.length], [false, true, 4.9, "A06-A06", 1]);
	b.told = "none";
	void b.recorder.do({ do: "redo", value: "c-v1", ticks: 4 * 120_000 });
	await settle();
	b.told = "";
	await b.push("line");
	await b.press("countIn", "0");
	await b.push("now");
	await record();
	same("nor after a microphone that was not there", ["again" in b.sent, names.at(-1)], [false, "A06-A06"]);
	// From the panel of a clip, with the script somewhere else.
	await b.recorder.do({ do: "again", value: "c-v1", ticks: 4 * 120_000 });
	await b.push("start");
	await b.speak(1);
	lines("A07", 6);
	await b.press("stop");
	same("another take of a clip has the name of its line, whatever the script shows", [b.sent.again, names.at(-1)], ["c-v1", "A04-A04"]);
}
{
	const b = bench();
	await b.press("open");
	await b.press("countIn", "3");
	let held;
	const { seek, stop } = b.page;
	b.place.plays = true;
	b.page.stop = () => new Promise((done) => (held = done));
	await b.push("now");
	await b.push("now");
	await b.push("start");
	Object.assign(b.page, { seek, stop });
	held();
	await settle();
	const counts = [b.recorder.state.count];
	for (let i = 0; i < 2; i++) counts.push((await b.speak(1), b.recorder.state.count));
	same("pressed twice right before the countdown there is one", counts, [3, 2, 1]);
	await b.press("close");
}
{
	let opens;
	const b = bench();
	const open = b.page;
	const recorder = new Recorder(open, { keep: b.keep, open: () => new Promise((done) => (opens = done)), list: async () => [], now: () => b.now, wait: async () => {} });
	void recorder.do({ do: "now" });
	await settle();
	await recorder.close();
	let isShut = false;
	opens({ rate: RATE, latency: 0, device: "desk", name: "", flush: async () => {}, close: async () => (isShut = true) });
	await settle();
	same("ended while the microphone opens, nothing is recorded and it is off again", [recorder.state.phase, isShut], ["idle", true]);
}
{
	// The server takes the step back once, as when another window put something in that place at the same moment.
	const b = bench();
	const answers = [];
	b.server = () => new Promise((done) => answers.push(done));
	await take(b);
	same("until the server has a take, its copy stays in the browser", [b.is, (await b.keep.left("p")).length], ["review", 1]);
	await b.press("keep");
	same("and nobody is asked about it meanwhile", [b.is, (await b.keep.left("p")).length], ["idle", 1]);
	b.clips.clear();
	b.log.length = 0;
	answers.shift()(false);
	await settle();
	same("a take the server took back is put there again", [b.log, b.sent.media, b.sent.at, (await b.keep.left("p")).length], [["sound.take"], "v1", 4, 1]);
	answers.shift()(true);
	await settle();
	same("then the browser forgets it", (await b.keep.left("p")).length, 0);
	void b.recorder.do({ do: "redo", value: "c-v1", ticks: 4 * 120_000 });
	await b.speak(1);
	await b.press("now");
	b.clips.clear();
	b.sent = null;
	answers.shift()(false);
	await settle();
	same("one that took the place of all pieces of a line does so again", [b.sent.media, b.sent.again, b.sent.instead], ["v2", "c-v1", true]);
}
{
	// The same, and the line before it got longer meanwhile.
	const b = bench();
	const answers = [];
	let end = 4;
	b.server = () => new Promise((done) => answers.push(done));
	Object.assign(b.page, { before: (scene, at) => (at === end ? "line" : null), endOf: (scene, voice) => (voice === "line" ? end : null) });
	await take(b);
	await b.press("keep");
	b.clips.clear();
	end = 6.5;
	answers.shift()(false);
	await settle();
	same("a take the server took back goes behind the line before it, where that ends now", [b.sent.media, b.sent.at], ["v1", 6.5]);
	answers.shift()(true);
	await settle();
}
{
	const b = bench();
	await take(b);
	b.clips.clear();
	b.log.length = 0;
	const isKept = await b.press("onward");
	same("a take that an undo took away is back when it is kept", [isKept, b.log.slice(0, 2), b.sent.media, b.is], [true, ["sound.take", "back"], "v1", "idle"]);
	await take(b);
	b.clips.delete("c-v2");
	b.fails["sound.take"] = 1;
	same("without the server it is not called kept, and it says why", [await b.press("onward"), b.is], [false, "review gone"]);
	same("and a second try puts it back", [await b.press("onward"), b.sent.media, b.is], [true, "v2", "idle"]);
}
{
	// Two windows name their takes at the same moment, and the answer of this one's upload gets lost.
	const b = bench();
	await take(b);
	await b.press("keep");
	const [theirs] = b.bin;
	theirs.name = "Voice 2.wav";
	b.fails.upload = 1;
	await take(b, 3);
	same("the upload did not arrive", b.is, "recovery away");
	await b.press("retry");
	same("a file of another window with the same name is not taken for it", [b.is, b.bin.length, b.sent.media], ["review", 2, "v2"]);
}
{
	// The page was left before the server answered, though it had the take.
	const b = bench();
	b.server = () => new Promise(() => {});
	await take(b);
	const next = bench({ keep: b.keep, clips: b.clips, bin: b.bin });
	await next.recorder.look();
	same("a take that is in the project is not offered again", [next.is, (await b.keep.left("p")).length], ["idle", 0]);
}
{
	const b = bench();
	const told = [];
	b.page.other = (name) => told.push(name);
	b.has = "desk";
	await b.press("open");
	await b.press("device", "usb");
	same("another microphone than the chosen one is named", told, ["Desk"]);
	await b.press("close");
	await b.press("open");
	same("once", told, ["Desk"]);
	b.has = "usb";
	await b.press("quieter");
	b.has = "desk";
	await b.press("quieter");
	same("and again after it was back", told, ["Desk", "Desk"]);
}
{
	const all = [{ id: "default", name: "Default - Headset Microphone (USB)" }, { id: "a", name: "Microphone (USB)" }, { id: "b", name: "Headset Microphone (USB)" }];
	same("the one of the system has the name of the real one, the longest that fits", nameOf({ device: "default", name: all[0].name }, all), all[2].name);
	same("a chosen one its own", nameOf({ device: "a", name: "x" }, all), all[1].name);
	same("without a list it is what the browser says", nameOf({ device: "z", name: "Built-in" }, []), "Built-in");
}
{
	// A microphone that lives and gives nothing, from its first moment.
	const b = bench();
	const opens = () => b.log.filter((one) => one === "mic on").length;
	await b.push("open");
	await b.press("countIn", "0");
	await b.push("start");
	await b.nothing(1.4);
	same("nothing for a moment is left alone", opens(), 1);
	await b.nothing(0.1);
	same("then it is opened again, and the take goes on", [opens(), b.recorder.state.phase, b.log.includes("mic off")], [2, "recording", true]);
	await b.speak(1);
	same("who speaks is told that nothing was heard", b.is, "recording woke");
	await b.speak(6);
	same("for a while", b.is, "recording good");
	await b.press("stop");
	same("and again when it is done", b.is, "review take-gaps");
	check("what was said lies where it was said", Math.abs(b.sent.length - 8.6) < 0.15, b.sent.length);
}
{
	// One that is muted gives the same, and is not opened for ever.
	const b = bench();
	const opens = () => b.log.filter((one) => one === "mic on").length;
	await b.push("open");
	for (let i = 0; i < 12; i++) await b.nothing(1);
	same("a muted one is opened again twice at the most, and it says that nothing comes", [opens(), b.is], [3, "setup silent"]);
}
{
	// One that shuts itself off between the words, and one that dies in the middle.
	for (const [shuts, wanted] of [[true, 1], [false, 2]]) {
		const b = bench();
		const opens = () => b.log.filter((one) => one === "mic on").length;
		await b.push("open");
		await b.press("countIn", "0");
		await b.push("start");
		await b.speak(1);
		if (shuts) await b.nothing(0.5);
		await b.speak(1);
		await b.nothing(4);
		same(shuts ? "a microphone that shuts itself off between words is left alone" : "one that dies in the middle of a take is opened again", opens(), wanted);
	}
}
{
	// Ended while it is being opened again: nothing stays open.
	const b = bench();
	await b.push("open");
	await b.press("countIn", "0");
	await b.push("start");
	await b.speak(1);
	void b.nothing(3);
	await b.press("stop");
	for (let i = 0; i < 20; i++) await settle();
	same("a take that is ended meanwhile is kept, and no microphone stays on", [b.recorder.state.phase, b.log.filter((one) => one === "mic on").length], ["review", b.log.filter((one) => one === "mic off").length]);
}
{
	/** The frames of a film that plays from second 3, and at which of them the take ends, or -1. */
	const ends = (frames, length) => {
		const going = new Going();
		return frames.findIndex(([time, at, playing = true]) => going.isLeft({ time, at: at + 3, playing, length }));
	};
	const steady = (from, to) => Array.from({ length: Math.round((to - from) * 60) }, (_, i) => [from + i / 60, from + i / 60]);
	same("a film that plays keeps the take", ends(steady(0, 20)), -1);
	same("so does a computer that stood still: an old frame, then the right one", ends([...steady(0, 4), [5.2, 4.02], [5.22, 5.22], ...steady(5.24, 9)]), -1);
	same("also when it stood still as the take began", ends([[0.8, 0], [0.82, 0.82], ...steady(0.84, 5)]), -1);
	same("a film that falls behind keeps it", ends([...steady(0, 3), ...steady(3, 9).map(([time, at]) => [time + 1, at])]), -1);
	const jumped = [...steady(0, 4), [4.02, 6]];
	same("the playhead moved on ends it", ends(jumped), jumped.length - 1);
	const back = [...steady(0, 4), [4.02, 3.5]];
	same("moved back too", ends(back), back.length - 1);
	const paused = [...steady(0, 4), [4.02, 4, false]];
	same("and a pause", ends(paused), paused.length - 1);
	same("but not the end of the film", ends([...steady(0, 4), [4.02, 4, false], [4.04, 4, false], [6, 4, false]], 7), -1);
}
{
	// The whole script in one go: the film does not play, and each line leaves a mark.
	const b = bench({ place: { project: "p", scene: "s", at: 4, lines: { first: "A01", last: "A01" }, letters: 16, line: 0 } });
	const sent = [];
	const ended = [];
	b.page.whole = async (project, fields) => {
		if (b.away) throw new TypeError("Failed to fetch");
		sent.push(fields);
		return { lines: fields.lines.length };
	};
	b.page.allSaid = (got, more) => ended.push([got, more.told, more.media]);
	const show = (n) => {
		b.place = { ...b.place, lines: { first: `A0${n}`, last: `A0${n}` }, line: n - 1 };
		b.recorder.mark();
	};
	b.page.onward = () => b.place.line < 3 && show(b.place.line + 2);
	await b.press("countIn", "0");
	await b.push("whole");
	same("the whole script is read without the film", [b.is, b.recorder.state.whole, b.log], ["recording listening", true, ["mic on"]]);
	await b.speak(0.3, 0.001);
	await b.speak(1.5);
	await b.speak(1, 0.001);
	same("after a pause it is at the next line by itself", b.place.lines.first, "A02");
	// Misread, and said once more.
	await b.speak(1);
	await b.push("over");
	await b.speak(0.4, 0.001);
	await b.speak(2);
	same("a comma is no end of a line", b.place.lines.first, "A02");
	await b.speak(1, 0.001);
	same("the line that began again is over too", b.place.lines.first, "A03");
	// Nothing is said of it, and the last one is sent on with a key.
	await b.speak(0.5, 0.001);
	show(4);
	await b.speak(1.4);
	b.away = true;
	await b.push("whole");
	await settle();
	same("the server is away: it is kept and tried again", [b.is, b.recorder.busy], ["recovery away", true]);
	b.away = false;
	await b.push("retry");
	await settle();
	same("it is one file, and one step", [b.is, b.bin.length, sent.length, sent[0].media], ["idle", 1, 1, "v1"]);
	same("with the lines that were said", sent[0].lines.map(([code]) => code), ["A01", "A02", "A04"]);
	const [first, second, last] = sent[0].lines;
	check("each from its first sound to its last one", Math.abs(first[1] - 0.22) < 0.05 && Math.abs(first[2] - 1.96) < 0.05, JSON.stringify(first));
	check("one that began again has nothing of what was misread", Math.abs(second[1] - 4.12) < 0.05 && Math.abs(second[2] - 6.36) < 0.05, JSON.stringify(second));
	check("and the last one ends with the file", last[2] <= sent[0].length && sent[0].length - last[2] < 0.2, JSON.stringify([last, sent[0].length]));
	same("the page is told once", ended, [[{ lines: 3 }, "", "v1"]]);
	same("nothing else came into the film", b.log.filter((one) => one === "sound.take" || one === "play"), []);
	await b.push("now");
	await b.speak(1);
	same("the next take is one of a line again", [b.recorder.state.whole, b.log.includes("play")], [undefined, true]);
}
finish();
