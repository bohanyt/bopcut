// What a sound is like: how loud it is. Every call takes it piece by piece, as a mix gives it.

import { Loudness } from "./loudness.js";

export { Loudness };

/**
 * The pieces as `{ left, right, rate }`: AudioBuffers, or `[left, right]` with the rate beside them. Between two
 * pieces that took long the page gets a moment for itself.
 */
export async function* each(pieces, rate) {
	let since = performance.now();
	for await (const piece of pieces) {
		if (Array.isArray(piece)) yield { left: piece[0], right: piece[1] ?? piece[0], rate };
		else {
			const left = piece.getChannelData(0);
			yield { left, right: piece.numberOfChannels > 1 ? piece.getChannelData(1) : left, rate: piece.sampleRate };
		}
		if (performance.now() - since > 12) {
			await new Promise((done) => setTimeout(done));
			since = performance.now();
		}
	}
}

/** `{ lufs, peak }` of a sound, or null when it is silent. */
export async function loudness(pieces, { rate = 48000 } = {}) {
	let meter = null;
	for await (const { left, right, rate: its } of each(pieces, rate)) {
		meter ??= new Loudness(its);
		meter.add(left, right);
	}
	return meter?.result() ?? null;
}
