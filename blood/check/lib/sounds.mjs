/** A sound as a WAV file: `at(second)` is between -1 and 1. */
export function wav(seconds, at, rate = 16000) {
	const samples = Math.round(seconds * rate);
	const file = Buffer.alloc(44 + samples * 2);
	file.write("RIFF", 0);
	file.writeUInt32LE(36 + samples * 2, 4);
	file.write("WAVEfmt ", 8);
	file.writeUInt32LE(16, 16);
	file.writeUInt16LE(1, 20);
	file.writeUInt16LE(1, 22);
	file.writeUInt32LE(rate, 24);
	file.writeUInt32LE(rate * 2, 28);
	file.writeUInt16LE(2, 32);
	file.writeUInt16LE(16, 34);
	file.write("data", 36);
	file.writeUInt32LE(samples * 2, 40);
	for (let i = 0; i < samples; i++) file.writeInt16LE(Math.round(32767 * at(i / rate)), 44 + i * 2);
	return file;
}

/** A tone this loud, 1 being the loudest. */
export const tone = (loud, hertz = 440) => (t) => loud * Math.sin(t * hertz * 2 * Math.PI);
/** Two short knocks a second. */
export const knocks = (t) => 0.7 * Math.exp(-(t % 0.5) * 60) * Math.sin((t % 0.5) * 180 * 2 * Math.PI);
/** Something like talk: bursts of many lengths and pitches that never repeat, heard from second `from` on. Another `seed`, other talk. */
export function talk(from = 0, seed = 7) {
	const random = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
	const bursts = Array.from({ length: 48 }, () => ({ at: random() * 12, long: 0.05 + random() * 0.25, hertz: 200 + random() * 1800 }));
	return (t) => {
		let sum = 0;
		for (const { at, long, hertz } of bursts) {
			const now = t + from - at;
			if (now > 0 && now < long) sum += 0.25 * Math.sin((Math.PI * now) / long) * Math.sin(now * hertz * 2 * Math.PI);
		}
		return Math.max(-1, Math.min(1, sum));
	};
}
