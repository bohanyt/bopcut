// A film as somebody has it after weeks: with 800 clips two hours on 20 tracks, 3,000 captions, 200 recorded lines and 40
// compound clips. A smaller one is the beginning of it, so that as much is in view in each of them.
import { clip, compound, project, scene, sound, TEXT, track, video } from "./project.mjs";

const SHOT = 18_000;
const words = (i) => ["what", "she", `said ${i + 1}`].map((text, n) => ({ text, start: n * 0.6, end: n * 0.6 + 0.5 }));
const some = (count, make) => Array.from({ length: count }, (_, i) => make(i));

/** `clips` without the captions: 800 is the whole film. */
export function longFilm(clips = 800) {
	const part = clips / 800;
	const shots = Math.round(400 * part);
	const over = some(Math.round(160 * part), (i) => {
		const at = i * 45_000;
		const name = `Over ${i + 1}`;
		if (i % 4 === 0) return clip(`o${i}`, name, compound(`in${i / 4}`), at + 2000, 6000, { trimStart: 0, trimEnd: 0 });
		if (i % 4 === 1) return clip(`o${i}`, name, TEXT, at, 9000, { trimStart: 0, trimEnd: 0, params: { content: `A title ${i}`, fontSize: 14 } });
		const moves = { opacity: { keys: [0, 1].map((n) => ({ id: `k${n}`, time: n * 120_000, value: n, segmentToNext: "linear", tangentMode: "flat" })) } };
		return clip(`o${i}`, name, video(`m${(i % 4) + 1}`), at, 30_000, { animations: moves, params: { "transform.scaleX": 0.5, "transform.scaleY": 0.5 } });
	});
	const lines = some(Math.round(200 * part), (i) =>
		clip(`l${i}`, `Film · A${String(i + 1).padStart(3, "0")}`, sound(`v${i}`), i * 36_000, 8000, { trimStart: 0, trimEnd: 0, sourceDuration: 8000 * 120, params: { "voice.takes": [{ media: `v${i}`, length: 8, name: `line ${i + 1}` }] } }),
	);
	const sounds = some(Math.round(40 * part), (i) => clip(`q${i}`, `Sound ${i + 1}`, sound(`s${(i % 3) + 1}`), i * 180_000, 150_000, { params: { volume: -18 } }));
	const captions = some(Math.round(3000 * part), (i) =>
		clip(`w${i}`, `what she said ${i + 1}`, TEXT, i * 2400, 2000, { trimStart: 0, trimEnd: 0, captionOf: `c${Math.min(shots - 1, Math.floor((i * 2400) / SHOT))}`, caption: { words: words(i) }, params: { content: `what she said ${i + 1}`, fontSize: 8, "transform.positionY": 300 } }),
	);
	const spread = (list, count, make) => some(count, (k) => make(k, list.filter((_, i) => i % count === k)));
	return project("Long film", [
		scene(
			"s",
			"Main scene",
			[track("words", "Captions", "text", captions), ...spread(over, 10, (k, list) => track(`over${k}`, `Over ${k + 1}`, "video", list))],
			track("main", "Main track", "video", some(shots, (i) => clip(`c${i}`, `Shot ${i + 1}`, video(`m${(i % 4) + 1}`), i * SHOT, SHOT, { trimStart: (i % 50) * 60_000, trimEnd: 0 }))),
			[track("lines", "Lines", "audio", lines), ...spread(sounds, 7, (k, list) => track(`sound${k}`, `Sounds ${k + 1}`, "audio", list))],
			{ isMain: true },
		),
		...some(Math.ceil(over.length / 4), (i) =>
			scene(
				`in${i}`,
				`Card ${i + 1}`,
				[track(`in${i}t`, "", "text", [clip(`in${i}a`, "Words", TEXT, 0, 6000, { params: { content: `Card ${i}` } })])],
				track(`in${i}m`, "", "video", [clip(`in${i}b`, "Ground", video("m1"), 0, 6000)]),
				[],
				{ kind: "compound" },
			),
		),
	]);
}

/** Its files: four recordings and a file for every recorded line. */
export const longFiles = (clips = 800) => [
	...some(4, (i) => ({ id: `m${i + 1}`, name: `recording ${i + 1}.webm`, what: "video", seconds: 3600, hue: 90 * i })),
	...some(3, (i) => ({ id: `s${i + 1}`, name: `sound ${i + 1}.wav`, what: "sound", seconds: 154, silent: true })),
	...some(Math.round((200 * clips) / 800), (i) => ({ id: `v${i}`, name: `line ${i + 1}.wav`, what: "sound", seconds: 8, silent: true })),
];
