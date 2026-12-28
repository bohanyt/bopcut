// Ten minutes of a voice that talks, made up, with the words it says: node voice.mjs voice.wav words.json
// Each word is a run of syllables: a buzz of 110 Hz or so through three bands, as a throat and a mouth do it. Sentences
// go down at their end, with a breath after them and a longer pause now and then.
import { writeFileSync } from "node:fs";

const [, , sound, words] = process.argv;
const RATE = 16000;
const SECONDS = 600;
const SENTENCES = [
	"So this is the first thing I want to show you today.",
	"I went out early and the whole street was empty.",
	"Nobody told me that the shop would be closed.",
	"Look at this, it moves by itself.",
	"And then the rain came, of course.",
	"We waited for an hour and nothing happened.",
	"That is the moment when everything changed.",
	"You can hear it if you are very quiet.",
	"I think this is the best part of the day.",
	"Let me say that again, because it matters.",
];
const VOWELS = [[700, 1200, 2500], [400, 2000, 2600], [300, 870, 2300], [500, 1700, 2400], [600, 1000, 2400]];

let seed = 11;
const chance = () => ((seed = (seed * 48271) % 2147483647) / 2147483647);
const out = new Float32Array(RATE * SECONDS);
const said = [];
let phase = 0;

/** One syllable: from `at`, `long` seconds, `high` the pitch. */
function syllable(at, long, high, vowel) {
	const from = Math.round(at * RATE);
	const count = Math.round(long * RATE);
	const bands = VOWELS[vowel].map((hertz) => ({ hertz, a: 0, b: 0 }));
	for (let i = 0; i < count && from + i < out.length; i++) {
		const share = i / count;
		phase = (phase + (high * (1 - 0.12 * share)) / RATE) % 1;
		// The buzz of the throat, and a little breath.
		const buzz = 1 - 2 * phase + 0.25 * (chance() - 0.5);
		let heard = 0;
		for (const [k, band] of bands.entries()) {
			const turn = (2 * Math.PI * band.hertz) / RATE;
			const keep = 0.965;
			const next = buzz * (1 - keep) + 2 * keep * Math.cos(turn) * band.a - keep * keep * band.b;
			band.b = band.a;
			band.a = next;
			heard += next * [1, 0.6, 0.35][k];
		}
		out[from + i] += heard * Math.sin(Math.PI * share) ** 0.6 * 0.5;
	}
}

let at = 0.8;
for (let n = 0; at < SECONDS - 8; n++) {
	const all = SENTENCES[n % SENTENCES.length].split(" ");
	const pitch = 105 + 25 * chance();
	for (const [i, text] of all.entries()) {
		const start = at;
		const parts = Math.max(1, (text.match(/[aeiouy]+/gi) ?? []).length);
		for (let k = 0; k < parts; k++) {
			const long = 0.11 + 0.07 * chance();
			syllable(at, long, pitch * (1.15 - (0.3 * i) / all.length), Math.floor(chance() * VOWELS.length));
			at += long + 0.02;
		}
		said.push({ text, start: Math.round(start * 1000) / 1000, end: Math.round(at * 1000) / 1000 });
		at += 0.04 + 0.05 * chance();
	}
	at += n % 4 === 3 ? 1.6 + chance() : 0.35 + 0.4 * chance();
}

let most = 0;
for (const one of out) most = Math.max(most, Math.abs(one));
const wav = Buffer.alloc(44 + out.length * 2);
wav.write("RIFF", 0);
wav.writeUInt32LE(wav.length - 8, 4);
wav.write("WAVEfmt ", 8);
wav.writeUInt32LE(16, 16);
wav.writeUInt16LE(1, 20);
wav.writeUInt16LE(1, 22);
wav.writeUInt32LE(RATE, 24);
wav.writeUInt32LE(RATE * 2, 28);
wav.writeUInt16LE(2, 32);
wav.writeUInt16LE(16, 34);
wav.write("data", 36);
wav.writeUInt32LE(wav.length - 44, 40);
for (let i = 0; i < out.length; i++) wav.writeInt16LE(Math.round((out[i] / most) * 16000), 44 + i * 2);
writeFileSync(sound, wav);
writeFileSync(words, JSON.stringify(said));
