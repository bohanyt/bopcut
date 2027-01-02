// Stores what is said in a thread of its own. The pieces come straight from the thread of the sound (capture.js): a page
// that is busy with a long film holds none of them up, and one that is closed leaves them behind.

import { Clocks } from "./clocks.js";
import { openStore, finished } from "./keep.js";

/** Milliseconds of pieces that are kept until it is known which take they are of. */
const RECENT = 5000;

const store = openStore();
/** The take that is being made: `{ id, rate, clocks, ends }`. */
let take = null;
/** The microphone that is open. */
let line = null;
/** Each piece by its frame, and what has to be stored: it comes again and again as it grows, and the last one has all. */
const recent = new Map();
const waiting = new Map();
let writes = null;

/** A whole piece waits for the disk, so that a computer that falls loses little more than a page that does. What comes meanwhile goes together. */
async function write() {
	const opened = await store;
	while (waiting.size) {
		const all = [...waiting.values()];
		waiting.clear();
		const work = opened.transaction(["pieces"], "readwrite", { durability: all.some(({ isWhole }) => isWhole) ? "strict" : "relaxed" });
		const stored = finished(work);
		for (const { isWhole, ...piece } of all) work.objectStore("pieces").put(piece);
		work.commit?.();
		await stored;
	}
}

function add(piece) {
	const { id, rate, clocks } = take;
	const mine = { ...piece, ms: piece.ms - clocks.set };
	if (take.ends || (take.ends = clocks.slept(mine, rate))) return;
	waiting.set(piece.frame, { take: id, n: piece.frame, ...mine });
	// The page stores each piece too: one that can't be stored here is not lost with this.
	writes ??= write().catch(() => {}).finally(() => (writes = null));
}

function heard({ data: piece }) {
	if (take) return add(piece);
	recent.set(piece.frame, piece);
	for (const [frame, { ms }] of recent) if (piece.ms - ms >= RECENT) recent.delete(frame);
}

onmessage = async ({ data }) => {
	const { begin, rate, started, end, goes } = data;
	if (data.line) {
		// A take ends with its microphone, but for one that goes on with another (`goes`). The next one counts its frames anew,
		// and would write over what waits for its project.
		line?.close();
		line = data.line;
		line.onmessage = heard;
		if (take?.id !== goes) take = null;
		recent.clear();
	}
	if (begin) {
		take = { id: begin, rate, clocks: new Clocks(), ends: false };
		// The page was late to say so.
		for (const piece of recent.values()) if (piece.ms >= started) add(piece);
		recent.clear();
	}
	if (!end) return;
	if (take?.id === end) take = null;
	for (const [frame, piece] of waiting) if (piece.take === end) waiting.delete(frame);
	await writes;
	postMessage({ ended: end });
};
