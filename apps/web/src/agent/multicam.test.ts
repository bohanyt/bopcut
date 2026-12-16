import { describe, expect, mock, test } from "bun:test";
import type { LinedRecording } from "@/multicam/line-up-answer";
import { CLIPS, cutInto, FPS, multicam, pieceOf, recordings } from "@/multicam/__tests__/multicam-fixtures";
import type { CompoundElement, TScene, VideoElement, VideoTrack } from "@/timeline";
import { getHost, t } from "@/timeline/__tests__/compound-fixtures";
import type { AgentElement, LoadedMedia } from "./elements";

mock.module("@/services/renderer/compositor/wasm-compositor", () => ({ wasmCompositor: {} }));
mock.module("@/services/renderer/gpu-renderer", () => ({ gpuRenderer: {}, initializeGpuRenderer: async () => {}, isGpuAvailable: () => false }));
const { computeAgentDraft } = await import("./draft");
const { lineUpsForDraft } = await import("./line-up-prep");
const { buildSceneSnapshot } = await import("./snapshot");
const { fieldsMapOf } = await import("./stale");

const MATCH = CLIPS.map(({ elementId }) => ({ agentId: elementId }));
const FOUND: LinedRecording[] = [{ id: "media-cam-1", group: 0, at: 0, range: 10 }, { id: "media-cam-2", group: 0, at: 6, range: 30 }, { id: "media-mic", group: 0, at: -2, range: 40 }];
const run = (scenes: TScene[], ops: object | object[], more: Partial<Parameters<typeof computeAgentDraft>[0]> = {}) => computeAgentDraft({
	scenes, rootSceneId: "main", ops: [ops].flat() as never, mediaFor: () => undefined, canvas: { width: 1920, height: 1080 }, fps: FPS, ripple: false, lineUpOf: () => FOUND, ...more,
});
const contentOf = (scenes: TScene[]) => scenes.find(({ multicam: made }) => made)!;

describe("the multicam op", () => {
	test("lines the recordings up and makes one clip of them, with names and who is heard", () => {
		const out = run(recordings(), { op: "multicam", agent_id: "pod", name: "Episode 12", match: MATCH, names: ["Ana", "Budi"], sound: ["mic"] });
		expect(out.results[0]).toMatchObject({ ok: true, agentId: "pod", angles: ["Ana", "Budi"], sound: ["Mic"], lineUp: [{ agentId: "cam-2", by: 1.5 }, { agentId: "mic", by: 0 }], compound: { agentId: "pod" } });
		expect(pieceOf(out.scenes)).toMatchObject({ agentId: "pod", name: "Episode 12", angle: contentOf(out.scenes).multicam!.angles[0] });
		expect(contentOf(out.scenes).tracks.overlay.map(({ elements }) => elements[0].startTime / t(1))).toEqual([0, 6]);
	});

	test("without a choice of sound hears the microphone, else the camera nearest to the voice", () => {
		expect(run(recordings(), { op: "multicam", match: MATCH }).results[0]).toMatchObject({ ok: true, angles: ["Host", "Guest"], sound: ["Mic"] });
		expect(run(recordings(), { op: "multicam", match: MATCH.slice(0, 2) }).results[0]).toMatchObject({ ok: true, sound: ["Guest"] });
		expect(run(recordings(), { op: "multicam", match: MATCH, lineUp: false }, { hasSound: (id) => id !== "media-mic", lineUpOf: () => undefined }).results[0]).toMatchObject({ ok: true, sound: ["Host"] });
	});

	test("makes nothing of recordings it is not sure about, and lineUp:false keeps their places", () => {
		const unsure = FOUND.map((one) => (one.id === "media-cam-2" ? { ...one, group: 1 } : one));
		const out = run(recordings(), { op: "multicam", match: MATCH }, { lineUpOf: () => unsure });
		expect(out.results[0]).toMatchObject({ ok: false, error: "multicam: not lined up by their sound: cam-2 (weak). Put them in place, then send lineUp:false" });
		expect(contentOf(out.scenes)).toBeUndefined();
		const kept = run(recordings(), { op: "multicam", match: MATCH, lineUp: false }, { lineUpOf: () => undefined });
		expect(kept.results[0].lineUp).toBeUndefined();
		expect(contentOf(kept.scenes).tracks.overlay.map(({ elements }) => elements[0].startTime / t(1))).toEqual([0, 4.5]);
		expect(run(recordings(), { op: "multicam", match: MATCH }, { lineUpOf: () => [] }).results[0].error).toContain("With lineUp:false they keep their places");
	});

	test("only the ops that need it have their sound compared", async () => {
		const asked: string[][] = [];
		const ops = [{ op: "multicam", match: MATCH }, { op: "multicam", match: MATCH, lineUp: false }] as never[];
		const answers = await lineUpsForDraft({ ops, scenes: recordings(), rootSceneId: "main", mediaIdOf: () => undefined, hasSound: () => true, compare: async (ids) => { asked.push(ids); return FOUND; } });
		expect(asked).toEqual([["media-cam-1", "media-cam-2", "media-mic"]]);
		expect([...answers.keys()]).toEqual([ops[0]]);
	});

	test.each([
		[{ match: [MATCH[0]] }, "two or more"],
		[{ match: [MATCH[0], MATCH[0]], lineUp: false }, "one recording; give two or more"],
		[{ match: MATCH, names: ["a", "b", "c"] }, "3 names for 2 angles (Host, Guest)"],
		[{ match: MATCH, sound: ["title"] }, "sound title is none of these recordings"],
		[{ match: MATCH, angle: 1 }, "unknown field angle"],
		[{ match: MATCH, lineUp: "no" }, "lineUp must be true or false"],
	])("refuses %j", (op, error) => {
		const out = run(recordings(), { op: "multicam", ...op });
		expect(out.results[0].ok).toBe(false);
		expect(out.results[0].error).toContain(error);
	});

	test("a camera whose own sound is off, as an added video's is, is heard when it is chosen", () => {
		const scenes = recordings();
		for (const track of [getHost(scenes).tracks.main, ...getHost(scenes).tracks.overlay]) Object.assign(track.elements[0], { isSourceAudioEnabled: false });
		const out = run(scenes, { op: "multicam", match: MATCH.slice(0, 2) });
		expect(out.results[0]).toMatchObject({ ok: true, sound: ["Guest"] });
		expect(contentOf(out.scenes).tracks.overlay.map((track) => [(track as VideoTrack).muted, (track.elements[0] as VideoElement).isSourceAudioEnabled])).toEqual([[true, true], [false, true]]);
	});

	test("a locked recording is refused, also when only its split-off sound is locked", () => {
		const scenes = recordings();
		getHost(scenes).tracks.audio[0].locked = true;
		expect(run(scenes, { op: "multicam", match: MATCH }).results[0]).toMatchObject({ ok: false });
	});
});

describe("the multicam op with media", () => {
	const LOADED = new Map([
		["media-cam-1", { type: "video", name: "Host.mp4", duration: 60 }], ["media-cam-2", { type: "video", name: "Guest.mp4", duration: 50 }],
		["media-mic", { type: "audio", name: "Mic.wav", duration: 68 }], ["media-card-2", { type: "video", name: "Host.mp4", duration: 60 }], ["media-photo", { type: "image", name: "Photo.jpg" }],
	]);
	const loaded = (element: AgentElement): LoadedMedia | undefined => {
		const id = element.mediaId ?? (element.asset as { path: string }).path;
		const media = LOADED.get(id);
		return media && { id, ...media } as LoadedMedia;
	};
	const MEDIA = [...LOADED.keys()].slice(0, 3);
	const empty = () => { const scenes = recordings(); getHost(scenes).tracks = { ...getHost(scenes).tracks, overlay: [], audio: [], main: { ...getHost(scenes).tracks.main, elements: [] } }; return scenes; };
	const make = (op: object, scenes = empty(), more: Parameters<typeof run>[2] = {}) => run(scenes, { op: "multicam", ...op }, { mediaFor: loaded, ...more });

	test("makes the clip of recordings that are not on the timeline", () => {
		const out = make({ agent_id: "pod", media: MEDIA, names: ["Ana"], start: 2, track: { name: "Podcast" } });
		expect(out.results[0]).toMatchObject({
			ok: true, agentId: "pod", angles: ["Ana", "Guest"], sound: ["Mic"], compound: { agentId: "pod" },
			lineUp: [{ media: "media-cam-2", by: 8 }, { media: "media-cam-1", by: 2 }],
		});
		// The microphone came first, then camera 1 after 2 s and camera 2 after 8 s.
		expect(contentOf(out.scenes).tracks.overlay.map(({ elements }) => elements[0].startTime / t(1))).toEqual([2, 8]);
		const { overlay, main } = getHost(out.scenes).tracks;
		expect(main.elements).toEqual([]);
		expect(overlay.map(({ name, elements }) => [name, elements.map(({ startTime, trimStart }) => [startTime / t(1), trimStart / t(1)])])).toEqual([["Podcast", [[2, 2]]]]);
		expect(out.touched).toEqual([{ sceneId: "main", elementId: overlay[0].elements[0].id }]);
	});

	test("goes to the start of Main without more, and a new file is named as an add's asset", () => {
		const out = make({ media: ["media-cam-1", { path: "media-mic", type: "audio", name: "Mic" }], sound: ["Mic.wav"] }, empty(), { lineUpOf: () => FOUND.filter(({ id }) => id !== "media-cam-2") });
		expect(out.results[0]).toMatchObject({ ok: true, angles: ["Host"], sound: ["Mic"] });
		expect(getHost(out.scenes).tracks.main.elements.map(({ startTime }) => startTime)).toEqual([0 as never]);
	});

	test("lineUp:false starts them together", () => {
		const out = make({ media: MEDIA, lineUp: false }, empty(), { lineUpOf: () => undefined });
		expect(out.results[0].lineUp).toBeUndefined();
		expect(contentOf(out.scenes).tracks.overlay.map(({ elements }) => elements[0].startTime)).toEqual([0, 0] as never);
	});

	test.each([
		[{ media: [MEDIA[0]] }, "two or more recordings"],
		[{ media: [MEDIA[0], 3] }, "two or more recordings"],
		[{ media: [MEDIA[0], MEDIA[0]] }, "Host.mp4 is in media twice"],
		[{ media: [MEDIA[0], "media-photo"] }, "Photo.jpg is no recording"],
		[{ media: [MEDIA[0], "media-gone"] }, "media-gone did not load"],
		[{ media: MEDIA, match: MATCH }, "not both"],
		[{ media: MEDIA, start: -1 }, "start must be 0 or more"],
		[{ media: MEDIA, track: { compound: { agentId: "x" }, name: "a" } }, "track needs {name}"],
		[{ media: MEDIA, sound: ["cam-1"] }, "sound cam-1 is none of these recordings"],
		[{ media: ["media-cam-1", "media-card-2"], lineUp: false, sound: ["Host.mp4"] }, "Host.mp4 is the name of 2 recordings; give the media id (media-cam-1, media-card-2)"],
		[{ match: MATCH, start: 3 }, "start and track go with media"],
	])("refuses %j", (op, error) => {
		const out = make(op);
		expect(out.results[0]).toMatchObject({ ok: false, error: expect.stringContaining(error) });
		expect(contentOf(out.scenes)).toBeUndefined();
	});

	test("changes nothing over another clip, on a locked track, or when it is not sure of a recording", () => {
		const taken = make({ media: MEDIA }, recordings());
		expect(taken.results[0]).toMatchObject({ ok: false, error: expect.stringContaining("would overlap another clip on Main") });
		expect(contentOf(taken.scenes)).toBeUndefined();
		const locked = empty();
		getHost(locked).tracks.main.locked = true;
		expect(make({ media: MEDIA }, locked).results[0]).toMatchObject({ ok: false, error: expect.stringContaining("locked:") });
		const unsure = make({ media: MEDIA }, empty(), { lineUpOf: () => FOUND.map((one) => (one.id === "media-cam-2" ? { ...one, group: 1 } : one)) });
		expect(unsure.results[0]).toMatchObject({ ok: false, error: expect.stringContaining("media-cam-2 (weak). Add them to the timeline") });
	});

	test("their sound is compared before the draft", async () => {
		const ops = [{ op: "multicam", media: [...MEDIA, { path: "media-photo" }] }, { op: "multicam", media: MEDIA, lineUp: false }] as never[];
		const asked: string[][] = [];
		await lineUpsForDraft({ ops, scenes: empty(), rootSceneId: "main", mediaIdOf: (element) => loaded(element)?.id, hasSound: (id) => id !== "media-photo", compare: async (ids) => { asked.push(ids); return FOUND; } });
		expect(asked).toEqual([MEDIA]);
	});
});

describe("the size of every angle", () => {
	const VERTICAL = { canvas: { width: 1080, height: 1920 }, sizeOf: () => ({ width: 1920, height: 1080 }) };
	const FILL = { op: "angles", match: { agentId: "pod" }, fill: true };
	const sizes = (scenes: TScene[]) => contentOf(scenes).tracks.overlay.map(({ elements }) => Number(((elements[0].params["transform.scaleX"] as number) ?? 1).toFixed(2)));
	const made = (more: object = {}) => run(recordings(), { op: "multicam", agent_id: "pod", match: MATCH, lineUp: false, ...more }, VERTICAL);

	test("is set as the clip is made, or later with or without cuts", () => {
		expect(sizes(made({ fill: true }).scenes)).toEqual([3.16, 3.16]);
		const { scenes } = made();
		const out = run(scenes, FILL, VERTICAL);
		expect(out.results[0].ok).toBe(true);
		expect(sizes(out.scenes)).toEqual([3.16, 3.16]);
		expect(getHost(out.scenes).tracks).toEqual(getHost(scenes).tracks);
		const back = run(out.scenes, { ...FILL, fill: false, cuts: [[0, 1], [10, 2], [20, 1]] }, VERTICAL);
		expect(back.results[0].ok).toBe(true);
		expect(sizes(back.scenes)).toEqual([1, 1]);
		expect(getHost(back.scenes).tracks.main.elements).toHaveLength(3);
	});

	test("of new files is known from loading them", () => {
		const mediaFor = ({ mediaId }: AgentElement): LoadedMedia => ({ id: mediaId!, type: "video", name: mediaId!, duration: 20, width: 1920, height: 1080 });
		const scenes = recordings();
		getHost(scenes).tracks = { ...getHost(scenes).tracks, overlay: [], audio: [], main: { ...getHost(scenes).tracks.main, elements: [] } };
		const op = { op: "multicam", agent_id: "pod", media: ["a", "b"], lineUp: false, fill: true };
		// Each camera has an address, so the same draft can bring its speaker into view.
		const out = run(scenes, [op, { op: "set", match: { agentId: "pod-angle-2" }, params: { "transform.positionX": 300 } }], { ...VERTICAL, sizeOf: () => undefined, mediaFor });
		expect(out.results.map(({ ok }) => ok)).toEqual([true, true]);
		expect(sizes(out.scenes)).toEqual([3.16, 3.16]);
		expect(contentOf(out.scenes).tracks.overlay.map(({ elements: [clip] }) => [(clip as VideoElement).mediaId, clip.agentId, clip.params["transform.positionX"]])).toEqual([["a", "pod-angle-1", 0], ["b", "pod-angle-2", 300]]);
	});

	test("that the person chose since is refused as stale, or kept with onConflict keep", () => {
		const { scenes } = made();
		const theirs = scenes.map((scene) => {
			if (!scene.multicam) return scene;
			const [first, ...rest] = scene.tracks.overlay as VideoTrack[];
			const elements = first.elements.map((clip) => ({ ...clip, params: { ...clip.params, "transform.scaleX": 2, "transform.scaleY": 2 } }));
			return { ...scene, tracks: { ...scene.tracks, overlay: [{ ...first, elements }, ...rest] } };
		});
		const more = { ...VERTICAL, base: fieldsMapOf(scenes) };
		expect(run(theirs, FILL, more).results[0]).toMatchObject({ ok: false, error: expect.stringContaining("the user changed") });
		// What is as asked already is nobody's conflict.
		expect(run(theirs, FILL, { ...more, canvas: { width: 1920, height: 2160 } }).results[0].ok).toBe(true);
		const kept = run(theirs, FILL, { ...more, onConflict: "keep" });
		expect(kept.results[0]).toMatchObject({ ok: true, keptSize: ["cam-1"] });
		expect(sizes(kept.scenes)).toEqual([2, 3.16]);
	});

	test("is refused when a picture's size is not known, or is animated", () => {
		const { scenes } = made();
		const error = (op: object, more: object = VERTICAL) => run(scenes, op, more).results[0].error;
		expect(error(FILL, { ...VERTICAL, sizeOf: () => undefined })).toContain("the picture size of Host.mp4 is not known yet");
		expect(error({ ...FILL, fill: 1 })).toContain("fill must be true");
		expect(error({ ...FILL, to: 4 })).toContain("to goes with cuts");
		expect(error({ op: "multicam", match: MATCH, fill: "yes" })).toContain("fill must be true");
		const clip = contentOf(scenes).tracks.overlay[1].elements[0] as VideoElement;
		clip.animations = { "transform.scaleX": { keys: [{ id: "k", time: 0, value: 2, segmentToNext: "linear", tangentMode: "auto" }] } } as never;
		expect(error(FILL)).toContain("cam-2 has keyframes for its size");
	});
});

describe("the angle of a piece", () => {
	const cut = () => cutInto(run(recordings(), { op: "multicam", agent_id: "pod", match: MATCH, lineUp: false }).scenes, [[0, 10, 1], [10, 58, 2]]);
	const shown = (scenes: TScene[]) => getHost(scenes).tracks.main.elements.map((element) => contentOf(scenes).multicam!.angles.indexOf((element as CompoundElement).angle!) + 1);

	test("is set by number", () => {
		const out = run(cut(), [{ op: "set", match: { agentId: "pod" }, angle: 2, duration: 8 }, { op: "set", match: { agentId: "pod~2" }, angle: 1 }]);
		expect(out.results.map(({ ok }) => ok)).toEqual([true, true]);
		expect(shown(out.scenes)).toEqual([2, 1]);
	});

	test.each([
		[{ op: "set", match: { agentId: "pod" }, angle: 3 }, "angle is a number from 1 to 2: 1 Host, 2 Guest (pod)"],
		[{ op: "set", match: { agentId: "pod" }, angle: "2" }, "angle is a number from 1 to 2"],
		[{ op: "set", match: { agentId: "pod" }, angle: 2, duration: 4 }, "angle 2 (Guest) was not recorded here"],
	])("refuses %j", (op, error) => {
		expect(run(cut(), op).results[0]).toMatchObject({ ok: false, error: expect.stringContaining(error) });
	});

	test("is for a multicam clip only", () => {
		expect(run(recordings(), { op: "set", match: MATCH[0], angle: 1 }).results[0]).toMatchObject({ ok: false, error: expect.stringContaining("angle is for pieces of a multicam clip (cam-1)") });
	});

	test("that the person chose since is not changed back: refused as stale, or kept with onConflict keep", () => {
		const before = cut();
		const after = cut();
		const person = getHost(after).tracks.main.elements[0] as CompoundElement;
		getHost(after).tracks.main.elements[0] = { ...person, angle: contentOf(after).multicam!.angles[1], humanFields: ["angle"] };
		// The same ids as before: only the angle is new.
		const same = after.map((scene) => (scene.id === "main" ? scene : before.find(({ id }) => id === scene.id) ?? scene));
		const base = fieldsMapOf(same.map((scene) => (scene.id === "main" ? { ...scene, tracks: { ...scene.tracks, main: { ...scene.tracks.main, elements: [person, ...scene.tracks.main.elements.slice(1)] } } } : scene)));
		const op = { op: "set", match: { agentId: "pod" }, angle: 1 };
		expect(run(same, op, { base }).results[0]).toMatchObject({ ok: false, error: expect.stringContaining("the user changed angle") });
		expect(run(same, op, { base, onConflict: "keep" }).results[0]).toMatchObject({ ok: true, kept: ["angle"] });
		const taken = run(same, { ...op, take: ["angle"] }, { base, onConflict: "keep" });
		expect(taken.results[0].ok).toBe(true);
		expect(shown(taken.scenes)).toEqual([1, 2]);
	});

	test("ungroup gives the recording the piece shows and the sound", () => {
		const out = run(cut(), { op: "ungroup", match: { agentId: "pod~2" } });
		expect(out.results[0].ok).toBe(true);
		expect(getHost(out.scenes).tracks.main.elements.map(({ name }) => name)).toEqual(["Multicam clip 1", "Guest.mp4"]);
	});
});

describe("reading it", () => {
	const read = (scenes: TScene[]) => buildSceneSnapshot({ scenes, rootSceneId: "main", mediaName: new Map() });

	test("one entry says the angles, the sound, what shows from when, and where an angle has no picture", () => {
		const scenes = cutInto(multicam().scenes, [[0, 10, 1], [10, 20, 2], [20, 30, 2], [30, 60, 1]]);
		const [content] = read(scenes).compounds;
		expect(content.multicam).toEqual({ angles: ["Host", "Guest"], sound: ["Mic"], cuts: [[0, 1], [10, 2], [30, 1]], noPicture: { 2: [[0, 4.5], [54.5, 60]] } });
		expect(read(scenes).tracks.flatMap(({ elements }) => elements.map(({ compound }) => compound?.angle))).toEqual([1, 2, 2, 1]);
	});

	test("pieces that touch are read as one, and a camera only where it shows", () => {
		const scenes = cutInto(multicam().scenes, [[0, 10, 1], [10, 20, 2], [20, 60, 1]]);
		const [content] = read(scenes).compounds;
		expect(content.instances).toEqual([{ path: [pieceOf(scenes).id], compoundId: pieceOf(scenes).id, agentId: null, offset: 0, visible: [{ start: 0, end: 60 }] }]);
		const visible = Object.fromEntries(content.tracks.flatMap(({ elements }) => elements.map((element) => [element.agentId, element.visible.map(({ start, end }) => [start, end])])));
		expect(visible).toEqual({ "cam-1": [[0, 10], [20, 60]], "cam-2": [[10, 20]], mic: [[0, 60]] });
	});

	test("every piece of a long one is read, not only the first 32", () => {
		const scenes = cutInto(multicam().scenes, Array.from({ length: 60 }, (_, index) => [index, index + 1, (index % 2) + 1] as const));
		const [content] = read(scenes).compounds;
		expect(content.truncated).toBe(false);
		expect(content.multicam!.cuts).toHaveLength(60);
		expect(content.instances).toHaveLength(1);
	});

	test("an ordinary compound clip reads as before", () => {
		const { scenes } = run(recordings(), { op: "group", agent_id: "box", match: [MATCH[0], MATCH[1]] });
		const [content] = read(scenes).compounds;
		expect(content).not.toHaveProperty("multicam");
		expect(read(scenes).tracks.flatMap(({ elements }) => elements.flatMap(({ compound }) => (compound ? [Object.hasOwn(compound, "angle")] : [])))).toEqual([false]);
	});
});
