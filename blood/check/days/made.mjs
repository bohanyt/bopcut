// Writes the parts of the recording that FFmpeg puts together (media.sh):
//   node made.mjs picture FROM SECONDS   a small picture for each second, as raw RGB, 192 x 108
//   node made.mjs sound SECONDS FILE     its sound as WAV, and FILE.json with the words
import { writeFileSync } from "node:fs";
import { wav } from "../lib/sounds.mjs";
import { colourAt, speaksAt, toneAt } from "./signs.mjs";

const [, , what, one, two] = process.argv;
const WORDS = "so this is the day we went out and nobody told us that it would rain at all".split(" ");

if (what === "picture") {
	const [W, H] = [192, 108];
	for (let second = Number(one); second < Number(one) + Number(two); second++) {
		const colour = colourAt(second);
		const around = colourAt(second + 3).map((part) => part / 3 + 40);
		const picture = Buffer.alloc(W * H * 3);
		for (let y = 0; y < H; y++)
			for (let x = 0; x < W; x++) {
				const inside = Math.hypot(x - W / 2, y - H / 2) < 22;
				for (let k = 0; k < 3; k++) picture[(y * W + x) * 3 + k] = inside ? colour[k] : around[k] + ((x >> 4) + (y >> 4)) % 2 * 24;
			}
		if (!process.stdout.write(picture)) await new Promise((next) => process.stdout.once("drain", next));
	}
} else {
	const seconds = Number(one);
	writeFileSync(two, wav(seconds, (t) => (speaksAt(t) ? 0.25 * Math.sin(2 * Math.PI * toneAt(t) * t) * Math.min(1, (t % 0.5) * 50, (0.5 - (t % 0.5)) * 50) : 0), 24000));
	// Two words a second, and none where it rests.
	const words = [];
	for (let t = 0; t < seconds - 0.5; t += 0.5) if (speaksAt(t) && speaksAt(t + 0.2) && !(Math.floor(t) % 6 === 5)) words.push({ text: WORDS[words.length % WORDS.length], start: t + 0.03, end: t + 0.47 });
	writeFileSync(`${two}.json`, JSON.stringify(words));
}
