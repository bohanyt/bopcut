// Made-up projects in the format of the editor's project files, and the media that goes with them.
// All times here are in milliseconds.
const TICKS = 120;

/**
 * One clip. `what` holds what its kind needs, for example `video("m1")`. It starts 2 seconds into its
 * media, which goes on for 2 seconds more after it.
 */
export const clip = (id, name, what, start, length, more = {}) => ({
	id,
	name,
	...what,
	startTime: start * TICKS,
	duration: length * TICKS,
	trimStart: 2000 * TICKS,
	trimEnd: 2000 * TICKS,
	...(what.mediaId ? { sourceDuration: (length + 4000) * TICKS } : {}),
	params: {},
	...more,
});
export const video = (mediaId) => ({ type: "video", mediaId });
export const sound = (mediaId) => ({
	type: "audio",
	sourceType: "upload",
	mediaId,
});
export const TEXT = { type: "text" };
export const compound = (sceneId) => ({ type: "compound", sceneId });

export const track = (id, name, type, elements, more = {}) => ({
	id,
	name,
	type,
	elements,
	...more,
});

/** `overlay` goes from the top of the picture down, and `audio` below the main track. */
export const scene = (id, name, overlay, main, audio, more = {}) => ({
	id,
	name,
	isMain: false,
	...more,
	tracks: { overlay, main, audio },
});

export const project = (name, scenes, open = scenes[0].id) => ({
	metadata: { id: "p", name },
	scenes,
	currentSceneId: open,
	settings: {
		fps: { numerator: 30, denominator: 1 },
		canvasSize: { width: 1920, height: 1080 },
	},
	version: 31,
});

const MAIN = { isMain: true };

/** Ten clips on three tracks. `lib/page.mjs` knows where they are. */
export const SAMPLE = project("Trip", [
	scene(
		"s",
		"Main scene",
		[
			track("t1", "Titles", "text", [
				clip("c5", "Title", TEXT, 1000, 1800),
				clip("c6", "Meme", TEXT, 5000, 2200),
				clip("c7", "Sticker", TEXT, 12000, 1500),
			]),
		],
		track("t2", "Video", "video", [
			clip("c1", "Opening", video("m1"), 0, 3000),
			clip("c2", "Stream start", video("m2"), 3000, 4200),
			clip("c3", "Boss fight", video("m3"), 8000, 2500),
			clip("c4", "Reaction", video("m4"), 11000, 5000),
		]),
		[
			track("t3", "Audio", "audio", [
				clip("c8", "Music", sound("s1"), 0, 7000, { params: { volume: -20 } }),
				clip("c9", "Boom", sound("s2"), 7500, 1000),
				clip("c10", "Voice", sound("s3"), 9000, 8000),
			]),
		],
		MAIN,
	),
]);

/** A video is a colour that drifts from `hue` on, and a sound is a quiet tone. */
export const FILES = [
	{ id: "m1", name: "opening.webm", what: "video", seconds: 7, hue: 210 },
	{ id: "m2", name: "stream.webm", what: "video", seconds: 8.2, hue: 20 },
	{ id: "m3", name: "boss.webm", what: "video", seconds: 6.5, hue: 280 },
	{ id: "m4", name: "reaction.webm", what: "video", seconds: 9, hue: 120 },
	{ id: "s1", name: "music.wav", what: "sound", seconds: 11, tone: 220 },
	{ id: "s2", name: "boom.wav", what: "sound", seconds: 5, tone: 110 },
	{ id: "s3", name: "voice.wav", what: "sound", seconds: 12, tone: 330 },
];

/** A project with these clips on its main track, and other tracks around it. */
export const simple = (clips, overlay = [], audio = []) =>
	project("Simple", [
		scene(
			"s",
			"Main scene",
			overlay,
			track("m", "Main track", "video", clips),
			audio,
			MAIN,
		),
	]);

/** `count` clips on three tracks, 1.5 seconds each. */
export function big(count) {
	const clips = (name, what) =>
		Array.from({ length: count / 3 }, (_, i) =>
			clip(`${name}${i}`, `${name} ${i + 1}`, what(i), i * 1600, 1500, {
				trimStart: (i % 5) * 500 * TICKS,
				trimEnd: (4 - (i % 5)) * 500 * TICKS,
			}),
		);
	return simple(
		clips("Video", (i) => video(`m${(i % 4) + 1}`)),
		[
			track(
				"t",
				"Titles",
				"text",
				clips("Titles", () => TEXT),
			),
		],
		[
			track(
				"a",
				"Audio",
				"audio",
				clips("Audio", () => sound("s1")),
			),
		],
	);
}

/** `count` tracks above the main one and `count` below it, each with one clip. */
export function manyTracks(count) {
	const tracks = (name, type, what) =>
		Array.from({ length: count }, (_, i) =>
			track(`${type}${i}`, `${name} ${i + 1}`, type, [
				clip(`${type}-${i}`, `${name} clip ${i + 1}`, what, i * 300, 3000),
			]),
		);
	return simple(
		[clip("film", "The film", video("m1"), 0, 3000)],
		tracks("Text", "text", TEXT),
		tracks("Sound", "audio", sound("s1")),
	);
}

/** A main scene with a compound clip, whose scene has another one in it. */
export const NESTED = project("Nested", [
	scene(
		"s",
		"Main scene",
		[],
		track("t1", "Main track", "video", [
			clip("a", "Start", video("m1"), 0, 3000),
			clip("b", "Intro card", compound("inner"), 3000, 6000),
		]),
		[],
		MAIN,
	),
	scene(
		"inner",
		"Intro card",
		[track("t2", "", "text", [clip("c", "Hello", TEXT, 1000, 3000)])],
		track("t1", "", "video", [clip("d", "Deeper", compound("deep"), 0, 9000)]),
		[],
		{ kind: "compound" },
	),
	scene(
		"deep",
		"The deepest scene",
		[],
		track("t1", "", "video", [clip("e", "Film", video("m2"), 0, 12000)]),
		[],
		{ kind: "compound" },
	),
]);
