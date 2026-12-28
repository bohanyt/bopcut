// Projects as the editor keeps them, for the checks that open whole ones: made-up clips of the files of make-media.sh.

export const T = 120000;
export const place = { "transform.positionX": 0, "transform.positionY": 0, "transform.scaleX": 1, "transform.scaleY": 1, "transform.rotate": 0, opacity: 1, blendMode: "normal" };
export const sound = { volume: 0, fadeIn: 0, fadeOut: 0, muted: false };
export const video = (id, start, duration, trim, more = {}) => ({ type: "video", id, name: id, mediaId: "steady.mp4", startTime: start * T, duration: duration * T, trimStart: trim * T, trimEnd: 0, sourceDuration: 3 * T, isSourceAudioEnabled: false, hidden: false, params: { ...place, ...sound }, ...more });
export const text = (id, start, duration, content) => ({ type: "text", id, name: id, startTime: start * T, duration: duration * T, trimStart: 0, trimEnd: 0, hidden: false, params: { ...place, "transform.positionY": 135, content, fontFamily: "Liberation Sans", fontSize: 10, color: "#00ff00", textAlign: "center", fontWeight: "bold" } });

/** Three cuts: frames 30 to 59, then 0 to 29, then 30 to 89 at twice the speed. A text from 0.5 to 1.5, a tone below. */
export const project = ({ words = "GREEN", main = null, scene = {}, overlay = null, audio = null, seconds = 3 } = {}) =>
	JSON.stringify({
		version: 31,
		currentSceneId: "s1",
		metadata: { id: "p1", name: "made up", duration: seconds * T, createdAt: "2026-01-01T00:00:00.000Z", updatedAt: "2026-01-01T00:00:00.000Z" },
		settings: { fps: { numerator: 30, denominator: 1 }, canvasSize: { width: 640, height: 360 }, background: { type: "color", color: "#000000" } },
		scenes: [
			{
				id: "s1",
				name: "Main scene",
				isMain: true,
				...scene,
				bookmarks: [],
				createdAt: "2026-01-01T00:00:00.000Z",
				updatedAt: "2026-01-01T00:00:00.000Z",
				tracks: {
					overlay: overlay ?? [{ id: "t2", name: "Text", type: "text", hidden: false, elements: words ? [text("words", 0.5, 1, words)] : [] }],
					main: { id: "t1", name: "Main Track", type: "video", muted: false, hidden: false, elements: main ?? [video("a", 0, 1, 1), video("b", 1, 1, 0), video("c", 2, 1, 1, { retime: { rate: 2, maintainPitch: false } })] },
					audio: audio ?? [{ id: "t3", name: "Sound", type: "audio", muted: false, elements: [{ type: "audio", sourceType: "upload", id: "tone", name: "tone", mediaId: "long.wav", startTime: 0, duration: 3 * T, trimStart: 0, trimEnd: 67 * T, sourceDuration: 70 * T, params: sound }] }],
				},
			},
		],
	});
export const files = [
	{ id: "steady.mp4", width: 320, height: 180, silent: true },
	{ id: "long.wav" },
];
