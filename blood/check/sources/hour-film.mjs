// The films of `hour-run.mjs` and `light-run.mjs`: clips from anywhere in recordings whose frames carry their numbers,
// captions word by word, music under it.

import { project, sound, T, text, video } from "./projects.mjs";

export const FPS = 30;
/** Seconds of a clip, and after how many the numbers of the recordings start again. */
export const CUT = 6;
export const PART = 120;

/** Whole numbers that look random and are the same each time. */
export const any = (i, below) => (Math.imul(i + 11, 2654435761) >>> 8) % below;
/** The film of so many clips of three files that are `length` seconds long: `at(frame)` says what it shows there. */
export function filmOf(count, name, length) {
	const seconds = count * CUT;
	const trims = Array.from({ length: count }, (_, i) => any(i, (length - 2 * CUT) / 2) * 2);
	const main = trims.map((trim, i) => video(`a${i}`, i * CUT, CUT, trim, { mediaId: `${name}-${i % 3}.mp4`, sourceDuration: length * T, isSourceAudioEnabled: name === "rec" }));
	// One each 1.8 seconds, the last 0.3 of them without words.
	const captions = Array.from({ length: Math.floor(seconds / 1.8) }, (_, i) => {
		const said = ["what", "they", "said", `${i}`];
		const clip = text(`c${i}`, i * 1.8, 1.5, said.join(" "));
		return { ...clip, caption: { approximate: false, words: said.map((word, k) => ({ text: word, start: k * 0.35, end: k * 0.35 + 0.3 })) }, params: { ...clip.params, "caption.activeEnabled": true, "caption.activeColor": "#00ff80", "caption.activeScale": 1.1 } };
	});
	const under = Array.from({ length: seconds / 60 }, (_, i) => ({ type: "audio", sourceType: "upload", id: `m${i}`, name: "music", mediaId: "long.wav", startTime: i * 60 * T, duration: 60 * T, trimStart: 0, trimEnd: 10 * T, sourceDuration: 70 * T, params: { ...sound, volume: -12 } }));
	const textOf = (more = {}) => project({ seconds, main, overlay: [{ id: "t2", name: "Text", type: "text", hidden: false, elements: captions }], audio: [{ id: "t3", name: "Music", type: "audio", muted: false, elements: under }], ...more });
	const at = (frame) => {
		const i = Math.floor(frame / (CUT * FPS));
		return { seconds: (frame + 0.5) / FPS, n: (trims[i] * FPS + (frame % (CUT * FPS))) % (PART * FPS), words: ((frame + 0.5) / FPS) % 1.8 < 1.5 };
	};
	return { seconds, text: textOf(), at, captions: captions.length };
}
