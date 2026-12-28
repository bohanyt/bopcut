/** One channel of samples from -1 to 1 as a WAV file of 16 bits. */
export function wavOf(samples, rate) {
	const bytes = samples.length * 2;
	const view = new DataView(new ArrayBuffer(44 + bytes));
	const letters = (at, text) => [...text].forEach((letter, i) => view.setUint8(at + i, letter.charCodeAt(0)));
	letters(0, "RIFF");
	view.setUint32(4, 36 + bytes, true);
	letters(8, "WAVEfmt ");
	// The length of these facts, then: plain samples, one channel, the rate, bytes a second, bytes and bits of a sample.
	[[16, 4], [1, 2], [1, 2], [rate, 4], [rate * 2, 4], [2, 2], [16, 2]].reduce((at, [value, size]) => {
		if (size === 4) view.setUint32(at, value, true);
		else view.setUint16(at, value, true);
		return at + size;
	}, 16);
	letters(36, "data");
	view.setUint32(40, bytes, true);
	samples.forEach((sample, i) => view.setInt16(44 + i * 2, Math.round(Math.max(-1, Math.min(1, sample)) * 32767), true));
	return new Blob([view], { type: "audio/wav" });
}
