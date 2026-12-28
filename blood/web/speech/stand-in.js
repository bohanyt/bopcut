// A worker for tests in place of worker.js, with the same messages and no model. It hears loud sound as
// speech, one word for every half second: "one", "two" and so on, counted from the start of the sound it
// is given. It is unsure of every "five". Quieter sound is music to it, and below -60 dB there is nothing.
const NUMBERS = ["one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten"];
const RATE = 16_000;
const HALF = RATE / 2;

const loud = (sound, from, to) => {
	let sum = 0;
	for (let i = from; i < to; i++) sum += sound[i] * sound[i];
	return Math.sqrt(sum / Math.max(1, to - from)) > 0.2;
};

const does = {
	load: () => ({ threads: 1 }),
	doubt({ sound }) {
		let spoken = 0;
		for (let at = 0; at + HALF <= sound.length; at += HALF) if (loud(sound, at, at + HALF)) spoken += 0.5;
		return { nobody: spoken >= 0.5 ? 0.1 : sound.length > 2 * RATE ? 0.6 : 0.9, languages: [["id", spoken ? 0.8 : 0.2], ["en", 0.1]] };
	},
	write({ sound, language }) {
		const words = [];
		for (let i = 0; (i + 1) * HALF <= sound.length; i++) if (loud(sound, i * HALF, (i + 1) * HALF)) words.push([`${NUMBERS[i % 10]}${language === "id" ? "" : `-${language}`}`, i / 2 + 0.05, i / 2 + 0.45, i % 10 === 4 ? 0.3 : 0.9]);
		return { words, sure: -0.2 };
	},
};

export function answer(data) {
	try {
		return { id: data.id, ok: true, got: does[data.do](data) };
	} catch (error) {
		return { id: data.id, ok: false, why: String(error?.message ?? error) };
	}
}

// In a page it is a worker. A test in Node calls `answer` itself.
if (typeof self !== "undefined" && typeof self.postMessage === "function" && typeof document === "undefined") self.onmessage = ({ data }) => self.postMessage(answer(data));
