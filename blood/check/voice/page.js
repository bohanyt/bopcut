// The page of the check: the recorder with a real microphone thread and the browser's own store. The server is the one of
// page-run.mjs, and what the project does with a take is only written down.

import { openMicrophone } from "../../web/voice/microphone.js";
import { Recorder } from "../../web/voice/recorder.js";

const project = new URLSearchParams(location.search).get("project") ?? "p";
const log = [];
let played = 0;
/** The click: seconds of the clock of the context that makes it. And how far that clock is behind the computer's. */
let clickAfter = 0;
const made = [];
const caught = [];

const answer = async (response) => {
	const value = await response.json();
	if (!value.ok) throw new Error(value.why);
	return value;
};
const page = {
	place: () => ({ project, scene: "s", at: 0 }),
	play: async () => ({ at: (played = Date.now()), latency: 0 }),
	stop: async () => {},
	mute: async () => {},
	send: async (_, message) => {
		log.push(message);
		if (message.do === "sound.take_name") return { name: "Voice 1" };
		return { clip: "c" };
	},
	voice: () => {
		const { at, length, media, name } = log.findLast((one) => one.do === "sound.take");
		return { at, end: at + length, media, takes: [{ media, length, name }], lines: null };
	},
	files: async () => (await answer(await fetch(`/media/${project}`))).files,
	upload: async (_, name, length, blob) => ({ id: (await answer(await fetch(`/media/${project}?name=${encodeURIComponent(name)}&duration=${length}`, { method: "PUT", body: blob }))).media }),
	read: async (_, id) => (await fetch(`/media/${project}/${id}`)).blob(),
	download: async (name, blob) => log.push({ saved: name, size: blob.size }),
};

/** A microphone made in the page: silence, and a click at a moment that is known. */
const wired = {
	enumerateDevices: async () => [],
	async getUserMedia() {
		const context = new AudioContext({ latencyHint: "interactive" });
		const out = context.createMediaStreamDestination();
		// Something soft all the time: a stream that is all silence may send nothing.
		const hum = new OscillatorNode(context, { frequency: 200 });
		hum.connect(new GainNode(context, { gain: 0.01 })).connect(out);
		hum.start();
		wired.click = (inSeconds) => {
			const tone = new OscillatorNode(context, { frequency: 1000 });
			tone.connect(new GainNode(context, { gain: 0.8 })).connect(out);
			const when = context.currentTime + inSeconds;
			tone.start(when);
			tone.stop(when + 0.05);
			clickAfter = when * 1000;
		};
		// Reads the clock of the sound and that of the computer together, where the sound is made.
		const code = `registerProcessor("clock", class extends AudioWorkletProcessor { process() { this.port.postMessage(Date.now() - currentTime * 1000); return true; } });`;
		await context.audioWorklet.addModule(URL.createObjectURL(new Blob([code], { type: "text/javascript" })));
		const clock = new AudioWorkletNode(context, "clock");
		clock.port.onmessage = ({ data }) => made.push(data);
		clock.connect(context.destination);
		wired.unplug = () => out.stream.getTracks()[0].dispatchEvent(new Event("ended"));
		return out.stream;
	},
};
// How long was said when the page goes, for the page after it.
addEventListener("pagehide", () => {
	if (recorder.state.phase !== "recording") return;
	localStorage.setItem("said", String((Date.now() - played) / 1000));
});
/** Nothing more comes from the thread of the microphone, as in a page that draws all the time. */
let isDeaf = false;
let heardWired = false;
/** So many of the next microphones live and give nothing. */
let numb = 0;
const maybeNumb = {
	enumerateDevices: () => navigator.mediaDevices.enumerateDevices(),
	getUserMedia: async (asked) => (numb-- > 0 ? new AudioContext().createMediaStreamDestination().stream : navigator.mediaDevices.getUserMedia(asked)),
};
const recorder = new Recorder(page, {
	async open(asked) {
		let rate = 0;
		const heard = (piece) => {
			if (isDeaf) return;
			if (rate) caught.push(piece.ms - (piece.frame / rate) * 1000);
			asked.heard(piece);
		};
		const microphone = await openMicrophone({ ...asked, heard, devices: heardWired ? wired : maybeNumb });
		rate = microphone.rate;
		return microphone;
	},
});

window.check = {
	log,
	recorder,
	state: () => recorder.state,
	do: (what, value) => recorder.do({ do: what, value }),
	look: () => recorder.look(),
	wire: () => (heardWired = true),
	numb: (many) => (numb = many),
	click: (inSeconds) => wired.click(inSeconds),
	unplug: () => wired.unplug(),
	deaf: () => (isDeaf = true),
	/** When the film began, by the clock of the computer. */
	played: () => played,
	/** The page draws: it does nothing else for most of the time. */
	draws() {
		setInterval(() => {
			for (const until = performance.now() + 250; performance.now() < until; );
		}, 260);
	},
	/** When the last piece that is stored ends, by the same clock: all there would be without the file of the thread. */
	async stored() {
		const ask = (request) => new Promise((done, fail) => Object.assign(request, { onsuccess: () => done(request.result), onerror: () => fail(request.error) }));
		const store = await ask(indexedDB.open("bopcut-voice"));
		const pieces = await ask(store.transaction("pieces").objectStore("pieces").getAll());
		const [take] = await ask(store.transaction("takes").objectStore("takes").getAll());
		store.close();
		const last = pieces.at(-1);
		return { play: take?.play ?? 0, end: last ? last.ms + (last.samples.length / take.rate) * 1000 : 0 };
	},
	/** When the click was heard, in seconds after the film began. */
	clicked: () => (Math.min(...made) + clickAfter - played) / 1000,
	/** How much the two clocks wandered while it was recorded, in milliseconds. */
	wandered: () => [made, caught].map((all) => Math.round(Math.max(...all) - Math.min(...all))),
};
await recorder.look();
window.check.ready = true;
