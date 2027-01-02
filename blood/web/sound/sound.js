// The effects of a clip or a track as a node of Web Audio. How to use it is in README.md.

export { delay, lead, tail, without, works } from "./settings.js";

const loaded = new WeakMap();

/** Loads the effects into a context. Ask for it before the first node; again costs nothing. */
export function ready(context) {
	let loads = loaded.get(context);
	if (!loads) {
		loads = context.audioWorklet
			? context.audioWorklet.addModule(new URL("./processor.js", import.meta.url).href)
			: Promise.reject(new Error("This page can only play effects over https or on this computer itself."));
		loaded.set(context, loads);
		// One that failed may be tried again.
		loads.catch(() => loaded.delete(context));
	}
	return loads;
}

/** Only what can be sent to another thread, and only settings of sound: a project may hold more. */
const plain = (settings) => Object.fromEntries(Object.entries(settings ?? {}).filter(([, value]) => ["string", "number", "boolean"].includes(typeof value)));

/**
 * A node with all effects in `settings`, in their order. `end` is the time of the context at which the clip ends, `zero`
 * that at which the timeline begins, which can lie before the context: what moves by itself in an effect goes by it, and
 * sounds the same wherever the playing began.
 */
export function make(context, settings, { end = null, zero = 0 } = {}) {
	return new AudioWorkletNode(context, "bopcut-effects", {
		numberOfInputs: 1,
		numberOfOutputs: 1,
		outputChannelCount: [2],
		channelCount: 2,
		channelCountMode: "explicit",
		channelInterpretation: "speakers",
		processorOptions: { settings: plain(settings), end, zero },
	});
}

/** Other settings while it plays. */
export function change(node, settings) {
	node.port.postMessage({ settings: plain(settings) });
}

/** The clip ends at this time of the context, or never (`null`): an echo stops there, a reverb rings on. */
export function end(node, seconds) {
	node.port.postMessage({ end: seconds });
}

/** Calls `heard` about 20 times a second with `{ comp: { level, down }, … }` in decibels; `null` stops it. */
export function meter(node, heard) {
	node.port.onmessage = heard ? ({ data }) => heard(data) : null;
	node.port.postMessage({ meter: !!heard });
}

/**
 * A node that hears how loud everything is: connect the mix to it, beside where it goes already. Ten times a second
 * `heard({ lufs, short, whole, peak, sides })` gets the loudness of the last 0.4 seconds, of the last three and of all
 * since `afresh`, null when silent, the highest peak in decibels, and how high each side went just now, 1 for full.
 * `drop` takes it out. `meter.js` makes a meter of it.
 */
export function loudnessMeter(context, heard) {
	const node = new AudioWorkletNode(context, "bopcut-loudness", { numberOfInputs: 1, numberOfOutputs: 0, channelCount: 2, channelCountMode: "explicit" });
	node.port.onmessage = ({ data }) => heard(data);
	return node;
}

/** A loudness meter forgets what it heard, as when the film plays again. */
export function afresh(node) {
	node.port.postMessage({ afresh: true });
}

/** Takes the node out for good. */
export function drop(node) {
	node.port.postMessage({ stop: true });
	node.port.onmessage = null;
	node.disconnect();
}
