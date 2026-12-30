// A made-up project that has every kind of clip, and clips that go with each other in every way there is.
const S = 120000;
const STAMP = "2026-01-02T03:04:05.678Z";

const clip = (id, type, start, end, more = {}) => ({
	id,
	type,
	name: id,
	startTime: Math.round(start * S),
	duration: Math.round((end - start) * S),
	trimStart: 0,
	trimEnd: 0,
	params: {},
	...more,
});
const film = (id, start, end, more = {}, from = 1, media = "film") =>
	clip(id, "video", start, end, {
		mediaId: media,
		trimStart: Math.round(from * S),
		trimEnd: Math.round((30 - from - (end - start)) * S),
		sourceDuration: 30 * S,
		...more,
	});
const track = (id, type, elements, more = {}) => ({ id, name: id, type, elements, hidden: false, muted: false, ...more });
const scene = (id, tracks, more = {}) => ({ id, name: id, isMain: id === "s", tracks, bookmarks: [], createdAt: STAMP, updatedAt: STAMP, ...more });
const key = (time, value) => ({ id: `k${time}`, time: Math.round(time * S), value, segmentToNext: "linear", tangentMode: "flat" });

/** The files, as the server tells about them. */
export const FILES = [
	{ id: "film", kind: "video", width: 1920, height: 1080, length: 30 },
	{ id: "phone", kind: "video", width: 720, height: 1280, length: 30 },
	{ id: "photo", kind: "image", width: 1600, height: 1200 },
	{ id: "song", kind: "audio", length: 60 },
];

/** `random` makes one a little different from the next: what is locked, closes gaps, or lies in space. */
export function busy(random) {
	const closes = random.below(2) === 0;
	// A project that closes gaps has none on its main track.
	const last = closes ? 14 : 13;
	const words = ["Wait", "what", "was", "that"].map((text, i) => ({ text, start: i * 0.4, end: i * 0.4 + 0.35, ...(i === 2 ? { highlight: true } : {}) }));
	const main = track("main", "video", [
		film("take", 0, 4, { effects: [{ id: "e1", type: "blur", params: { intensity: 12 }, enabled: true }, { id: "e2", type: "glow", params: {}, enabled: true }], params: { volume: -3 } }),
		film("next", 4, 8, { isSourceAudioEnabled: false, masks: [{ id: "m1", type: "ellipse", params: { width: 0.5, height: 0.5 } }] }, 8),
		clip("photo", "image", 8, 11, { mediaId: "photo", params: { "box.shape": 1, "box.fit": "cover" } }),
		film("fast", 11, last, { retime: { rate: 2 }, trimEnd: (29 - 2 * (last - 11)) * S }, 1, "phone"),
		clip("inside", "compound", 14, 17, { sceneId: "inner", sourceDuration: 4 * S, trimEnd: S }),
		clip("cams", "compound", 17, 21, { sceneId: "cameras", angle: "cam-2", sourceDuration: 6 * S, trimEnd: 2 * S }),
	]);
	const overlay = [
		track("shapes", "graphic", [
			clip("star", "graphic", 0, 4, { definitionId: "star", attachedTo: { to: ["photo"], rest: { x: 0, y: 0, z: 0, rotate: 0, rotateX: 0, rotateY: 0, scaleX: 1, scaleY: 1 } } }),
			clip("hat", "sticker", 5, 7, { stickerId: "icons:mdi:home", intrinsicWidth: 200, intrinsicHeight: 120, animations: { "transform.positionX": { keys: [key(0, 0), key(1, 300)] } } }),
			clip("box", "graphic", 9, 12, { definitionId: "rectangle", params: { fill: "#ff0000" }, animations: { opacity: { keys: [key(0, 0.5)], follow: { to: ["hat"], path: "opacity", amount: 1, offset: 0, delay: 0 } } } }),
		]),
		track("waves", "graphic", [clip("wave", "graphic", 0, 4, { definitionId: "wave", captionOf: "take", params: { style: "dots" } })]),
		track("words", "text", [
			clip("said", "text", 0.5, 2.5, { captionOf: "take", params: { content: "Wait what was that" }, caption: { words } }),
			clip("more", "text", 2.5, 3.8, { captionOf: "take", params: { content: "eh here we go" }, caption: { words: ["eh", "here", "we", "go"].map((text, i) => ({ text, start: i * 0.3, end: i * 0.3 + 0.25 })) } }),
			clip("title", "text", 5, 8, { params: { content: "PART TWO", fontSize: 12 }, agentId: "hook", humanFields: ["params.content"] }),
			clip("end", "text", 15, 16, { params: { content: "bye" }, locked: random.below(2) === 0 }),
		]),
		track("mood", "effect", [clip("grain", "effect", 2, 9, { effectType: "grain", params: {} })]),
		track("over", "video", [
			film("goes", 4, 4.5, { transitionOf: "next", transitionFrom: "take", agentId: "next~crossfade", isSourceAudioEnabled: false, animations: { opacity: { keys: [key(0, 1), key(0.5, 0)] } } }, 5),
			film("small", 9, 12, { groupId: "g1", params: { "transform.scaleX": 0.4, "transform.scaleY": 0.4, "transform.positionX": 300 } }, 3, "phone"),
			clip("gone", "image", 13, 15, { mediaId: "photo", hidden: true }),
		]),
	];
	const audio = [
		track("music", "audio", [
			clip("tune", "audio", 0, 12, { sourceType: "upload", mediaId: "song", sourceDuration: 60 * S, trimEnd: 48 * S, params: { volume: -18 } }),
			clip("boom", "audio", 13, 14, { sourceType: "library", sourceUrl: "https://example.com/boom.mp3", params: {} }),
		]),
		track("voices", "audio", [
			clip("nextSound", "audio", 4, 8, { sourceType: "upload", mediaId: "film", trimStart: 8 * S, trimEnd: 18 * S, sourceDuration: 30 * S, params: { volume: 0 } }),
			clip("voice", "audio", 9, 10.5, { sourceType: "upload", mediaId: "song", sourceDuration: 60 * S, trimStart: 5 * S, trimEnd: 53.5 * S, groupId: "g1", params: { volume: 2, gateThreshold: -45 } }),
		]),
	];
	if (random.below(4) === 0) random.pick(overlay).locked = true;
	const inner = scene("inner", { overlay: [track("in-text", "text", [clip("in-title", "text", 0, 2, { params: { content: "inside" } })])], main: track("in-main", "video", [film("in-take", 0, 4)]), audio: [] }, { kind: "compound", ...(random.below(4) === 0 ? { space: "3d" } : {}) });
	const cameras = scene("cameras", { overlay: [track("cam-1", "video", [film("cam-a", 0, 6)])], main: track("cam-2", "video", [film("cam-b", 0, 6, {}, 1, "phone")]), audio: [] }, { kind: "compound", multicam: { angles: ["cam-1", "cam-2"] } });
	const other = scene("other", { overlay: [], main: track("other-main", "video", [clip("other-photo", "image", 0, 3, { mediaId: "photo" })]), audio: [] }, { canvasSize: { width: 1080, height: 1920 } });
	const first = scene("s", { overlay, main, audio }, {
		bookmarks: [
			{ id: "n1", time: 2 * S, note: "shorter?", author: "agent", createdAt: STAMP },
			{ id: "n2", time: 6 * S, duration: S, note: "Chapter: Two", author: "user", createdAt: STAMP, elementIds: ["title"] },
		],
	});
	return JSON.stringify({
		version: 32,
		metadata: { id: "p", name: "Made up", duration: 21 * S, createdAt: STAMP, updatedAt: STAMP },
		scenes: [first, inner, cameras, other],
		currentSceneId: "s",
		settings: { fps: random.below(3) === 0 ? { numerator: 30000, denominator: 1001 } : { numerator: 30, denominator: 1 }, canvasSize: { width: 1920, height: 1080 }, ripplesMain: closes, background: { type: "color", color: "#000000" } },
	});
}
