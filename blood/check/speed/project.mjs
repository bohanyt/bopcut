// A project of the random messages with 3,000 clips: a long recording in pieces, its words, its sound, and pictures
// over it, all after what the project had.
const S = 120000;
export const CLIPS = 3000;

export function long(text) {
	const project = JSON.parse(text);
	const scene = project.scenes.find((s) => s.id === "s");
	const add = (type, prefix, count, length, more) => {
		const from = 30;
		const elements = Array.from({ length: count }, (_, i) => ({
			id: `${prefix}${i}`,
			name: `${prefix}${i}`,
			startTime: Math.round((from + i * length) * S),
			duration: Math.round(length * S),
			trimStart: 0,
			trimEnd: 0,
			params: {},
			...more(i),
		}));
		return { id: `${prefix}s`, name: `${prefix}s`, type, elements, hidden: false, muted: false };
	};
	const film = (i) => ({ type: "video", mediaId: "film", trimStart: (i % 20) * S, trimEnd: (30 - 2 - (i % 20)) * S, sourceDuration: 30 * S });
	const had = scene.tracks.main.elements;
	const end = Math.max(...had.map((c) => c.startTime + c.duration));
	const pieces = add("video", "piece", 1000, 2, film).elements;
	// The main track goes on without a gap.
	const early = pieces[0].startTime - end;
	for (const c of pieces) c.startTime -= early;
	had.push(...pieces);
	scene.tracks.overlay.unshift(
		add("text", "cue", 900, 2, (i) => ({
			type: "text",
			captionOf: `piece${i}`,
			params: { content: "words of this piece" },
			caption: { words: ["words", "of", "this", "piece"].map((word, n) => ({ text: word, start: n * 0.4, end: n * 0.4 + 0.35 })) },
			startTime: pieces[i].startTime,
		})),
		add("video", "over", 300, 5, (i) => ({ type: "image", mediaId: "photo", animations: { opacity: { keys: [{ id: "k0", time: 0, value: 0, segmentToNext: "linear", tangentMode: "flat" }, { id: "k1", time: S, value: 1, segmentToNext: "linear", tangentMode: "flat" }] } }, params: { "transform.positionX": i } })),
	);
	scene.tracks.audio.push(add("audio", "sound", 775, 2, (i) => ({ type: "audio", sourceType: "upload", mediaId: "song", trimStart: (i % 50) * S, trimEnd: (58 - (i % 50)) * S, sourceDuration: 60 * S, params: { volume: -6 } })));
	return JSON.stringify(project);
}
