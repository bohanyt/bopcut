// A microphone of this computer. It is opened only after a person pressed something, and closed as soon as it is not
// needed: the browser shows a light all the while.

import { Ring, sharedRing } from "./tail.js";

/** So long may the browser take to let go of the microphone, in milliseconds. After a computer slept it may never say that it did. */
const CLOSES = 2000;

/** Why it didn't open, as a word of the panel (`blood/sound/recorder.blood`). */
function reason(error) {
	if (["NotFoundError", "OverconstrainedError", "DevicesNotFoundError"].includes(error?.name)) return "none";
	if (["NotReadableError", "AbortError", "TrackStartError"].includes(error?.name)) return "busy";
	return "denied";
}

/** The microphones there are: `[{ id, name }]`. They have names only once one was allowed. */
export async function microphones(devices = navigator.mediaDevices) {
	const all = (await devices?.enumerateDevices?.().catch(() => [])) ?? [];
	return all.filter((one) => one.kind === "audioinput" && one.deviceId).map((one, i) => ({ id: one.deviceId, name: one.label || `${i + 1}` }));
}

/** Calls `changed()` when a microphone comes or goes, and when the browser may use one that it might not before. */
export async function watchMicrophones(changed, { mediaDevices, permissions } = globalThis.navigator ?? {}) {
	mediaDevices?.addEventListener?.("devicechange", changed);
	// Not every browser tells this of a microphone.
	const may = await permissions?.query?.({ name: "microphone" }).catch(() => null);
	may?.addEventListener?.("change", changed);
}

/**
 * What a microphone is called. The browser names the one of the system "Default - Headset (USB)", in the language of the
 * browser: the one meant is that whose name this ends with, the longest when there are several.
 */
export function nameOf({ device, name = "" }, all) {
	const real = all.filter((one) => one.name && !["default", "communications"].includes(one.id));
	const own = real.find(({ id }) => id === device);
	if (own) return own.name;
	const meant = real.filter((one) => name.endsWith(one.name)).map((one) => one.name);
	return meant.sort((a, b) => b.length - a.length)[0] ?? name;
}

async function streamOf(devices, device, quieter) {
	const audio = {
		// An echo is not in it: the preview is silent while it records. A level that moves by itself spoils a take.
		echoCancellation: false,
		autoGainControl: false,
		noiseSuppression: quieter,
		channelCount: { ideal: 1 },
	};
	if (!device) return devices.getUserMedia({ audio });
	try {
		return await devices.getUserMedia({ audio: { ...audio, deviceId: { exact: device } } });
	} catch (error) {
		// The one chosen last time is no longer here: any other.
		if (reason(error) !== "none") throw error;
		return devices.getUserMedia({ audio });
	}
}

/**
 * Opens a microphone. `heard({ frame, ms, samples, zeros })` gets ten pieces a second, `zeros` is how many samples in a row
 * were exactly zero at its end. `ended()` is called when it was unplugged. `line` is a port that gets every piece too, past
 * this page. `after` is `{ rate, memory, piece }` of one that was closed in the middle of a take: this one goes on from its
 * last piece. Answers `{ rate, latency, device, name, tail, memory, how, flush, close }`; when it can't, it throws an error with `told`.
 */
export async function openMicrophone({ device = "", quieter = false, heard, line, ended, after = null, devices = navigator.mediaDevices }) {
	let stream = null;
	let context = null;
	const shut = async () => {
		for (const track of stream?.getTracks() ?? []) {
			track.onended = null;
			track.stop();
		}
		if (context && context.state !== "closed") await Promise.race([context.close().catch(() => {}), new Promise((done) => setTimeout(done, CLOSES))]);
	};
	try {
		if (!devices?.getUserMedia) throw new Error("This page may not use a microphone.");
		stream = await streamOf(devices, device, quieter);
		context = new AudioContext({ latencyHint: "interactive", ...(after && { sampleRate: after.rate }) });
		await context.audioWorklet.addModule(new URL("./capture.js", import.meta.url).href);
		await context.resume();
	} catch (error) {
		await shut();
		throw Object.assign(new Error(error?.message ?? String(error)), { told: reason(error) });
	}
	const [track] = stream.getAudioTracks();
	const ring = after ? after.memory : sharedRing(context.sampleRate);
	const node = new AudioWorkletNode(context, "bopcut-voice", { numberOfInputs: 1, numberOfOutputs: 0, channelCount: 1, channelCountMode: "explicit", processorOptions: { ring, after: after && { frame: after.piece.frame, ms: after.piece.ms } } });
	const heardSoFar = ring && new Ring(ring);
	if (line) node.port.postMessage({ line }, [line]);
	// Without this the browser may take the source away while it still sounds.
	const source = context.createMediaStreamSource(stream);
	source.connect(node);
	let flushed = null;
	node.port.onmessage = ({ data }) => {
		if (data.samples.length) heard(data);
		if (data.last) flushed?.();
	};
	track.onended = () => ended?.();
	const set = track.getSettings?.() ?? {};
	return {
		rate: context.sampleRate,
		/** Seconds from a sound in the room to its samples here. */
		latency: Number(set.latency) > 0 && set.latency < 1 ? set.latency : 0.01,
		device: set.deviceId ?? device,
		name: track.label,
		/** What was heard from this frame on, at once: also what did not come as a piece yet. Null when that is nothing, or can't be told. */
		tail: (from) => heardSoFar?.after(from) ?? null,
		/** The memory that holds the last seconds (tail.js), or null. */
		memory: ring,
		/** What the browser says of it, for the log. */
		how: () => `Its track is ${track.readyState}${track.muted ? " and muted" : ""}.`,
		/** Everything that was said until now has gone to `heard` when this is done. */
		flush() {
			return new Promise((resolve) => {
				const late = setTimeout(resolve, 500);
				flushed = () => {
					clearTimeout(late);
					resolve();
				};
				node.port.postMessage({ flush: true });
			});
		},
		async close() {
			node.port.onmessage = null;
			node.port.postMessage({ stop: true });
			source.disconnect();
			await shut();
		},
	};
}
