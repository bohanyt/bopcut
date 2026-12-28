// How loud a sound is over time: what the rules of `text.speech` and `text.heard` go by.

/** The loudness of each `step` seconds in dB below full, rounded to tenths. Nothing at all is -120. */
export function levels(sound, rate, step) {
	const size = Math.round(rate * step);
	const out = [];
	for (let at = 0; at < sound.length; at += size) {
		const end = Math.min(at + size, sound.length);
		// A scrap at the end says nothing.
		if (end - at < size / 2 && out.length) break;
		let sum = 0;
		for (let i = at; i < end; i++) sum += sound[i] * sound[i];
		out.push(Math.max(-120, Math.round(100 * Math.log10(sum / (end - at) || 1e-12)) / 10));
	}
	return out;
}
