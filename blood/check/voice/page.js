// The page of the check: the recorder with a real microphone thread and the browser's own store. The server is the one of
// page-run.mjs, and what the project does with a take is only written down.

import { openMicrophone } from "../../web/voice/microphone.js";
import { Recorder } from "../../web/voice/recorder.js";

const project = new URLSearchParams(location.search).get("project") ?? "p";
const log = [];
let played = 0;
let clickAt = 0;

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
	files: async () => (await answer(await fetch(`/media/${project}`))).files,
	upload: async (_, name, length, blob) => ({ id: (await answer(await fetch(`/media/${project}?name=${encodeURIComponent(name)}&duration=${length}`, { method: "PUT", body: blob }))).media }),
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
			// Asked again when it sounds: the two clocks are read together then.
			setTimeout(() => (clickAt = Date.now() - (context.currentTime - when) * 1000), (inSeconds + 0.1) * 1000);
		};
		wired.unplug = () => out.stream.getTracks()[0].dispatchEvent(new Event("ended"));
		return out.stream;
	},
};
let heardWired = false;
const recorder = new Recorder(page, { open: (asked) => openMicrophone({ ...asked, ...(heardWired && { devices: wired }) }) });

window.check = {
	log,
	recorder,
	state: () => recorder.state,
	do: (what, value) => recorder.do({ do: what, value }),
	look: () => recorder.look(),
	wire: () => (heardWired = true),
	click: (inSeconds) => wired.click(inSeconds),
	unplug: () => wired.unplug(),
	/** When the click was heard, in seconds after the film began. */
	clicked: () => (clickAt - played) / 1000,
};
await recorder.look();
window.check.ready = true;
