import { describe, expect, mock, test } from "bun:test";
import type { TScene, VideoElement } from "@/timeline";
import { TICKS_PER_SECOND } from "@/wasm";

mock.module("@/services/renderer/compositor/wasm-compositor", () => ({ wasmCompositor: {} }));
mock.module("@/services/renderer/gpu-renderer", () => ({ gpuRenderer: {}, initializeGpuRenderer: async () => {}, isGpuAvailable: () => false }));
const { buildBundleScenes } = await import("./importer");
const { computeAgentDraft } = await import("./draft");
const { audibleClips } = await import("./packed-transcript");

const clip = (agent_id: string, extra: Record<string, unknown> = {}) => ({ agent_id, name: agent_id, start: 0, duration: 2, asset: "clip", ...extra });

describe("a video's own sound", () => {
	test("is off unless the element asks for it with sourceAudio", () => {
		const { tracks } = buildBundleScenes({
			bundle: { name: "t", width: 1920, height: 1080, assets: [], audio: [], overlay: [], main: [clip("quiet"), { ...clip("loud", { sourceAudio: true }), start: 2 }] },
			media: new Map([["clip", { id: "m", type: "video", width: 1920, height: 1080, duration: 10 }]]),
			sceneId: "main",
		});
		const [quiet, loud] = tracks.main.elements as VideoElement[];
		expect(quiet.isSourceAudioEnabled).toBe(false);
		expect(loud.isSourceAudioEnabled).toBe(true);
	});

	const video = { id: "m", name: "clip", type: "video", width: 1920, height: 1080, duration: 10, hasAudio: true } as const;
	const scene = (overlay: unknown[] = []) => [{
		id: "main", name: "main", isMain: true, bookmarks: [], createdAt: new Date(0), updatedAt: new Date(0),
		tracks: { main: { id: "t-main", name: "Main", type: "video", muted: false, hidden: false, elements: [] }, overlay, audio: [] },
	}] as unknown as TScene[];
	const add = (scenes: TScene[], extra: Record<string, unknown> = {}) => computeAgentDraft({
		scenes, rootSceneId: "main", ripple: false, canvas: { width: 1080, height: 1920 }, fps: { numerator: 30, denominator: 1 },
		ops: [{ op: "add", track: { name: "Clip" }, element: clip("talk", extra) }] as never, mediaFor: () => video as never,
	});
	const heard = (scenes: TScene[]) => audibleClips(scenes[0], scenes, [video]).map(({ element }) => element.agentId);

	test("a clip added with its sound on is heard, also on a new track (L020)", () => {
		expect(heard(add(scene(), { sourceAudio: true }).scenes)).toEqual(["talk"]);
		expect(heard(add(scene()).scenes)).toEqual([]);
		const { tracks } = buildBundleScenes({
			bundle: { name: "t", width: 1920, height: 1080, assets: [], audio: [], main: [], overlay: [{ name: "Clip", type: "video", elements: [clip("quiet"), { ...clip("loud", { sourceAudio: true }), start: 2 }] }] } as never,
			media: new Map([["clip", video]]), sceneId: "main",
		});
		expect(heard([{ ...scene()[0], tracks }])).toEqual(["loud"]);
	});

	test("a clip added with its sound on to a muted track is told of", () => {
		const muted = () => scene([{ id: "t-clip", name: "Clip", type: "video", muted: true, hidden: false, elements: [] }]);
		expect(add(muted(), { sourceAudio: true }).results[0]).toMatchObject({ ok: true, warnings: [expect.stringContaining("track Clip is muted")] });
		expect(add(muted()).results[0].warnings).toBeUndefined();
	});
});

// #1153: a video file on an audio track is that file's sound, like Extract audio makes it. A video clip
// there would export silent.
describe("a video file on an audio track", () => {
	const media = { id: "m", type: "video", width: 1920, height: 1080, duration: 10 } as const;
	const sound = { start: 1, duration: 2, trimStart: 3, speed: 2, params: { fadeIn: 0.4, fadeOut: 0.4, volume: -3 }, size: [960, 540] };
	const expectSound = (element: Record<string, any>) => {
		expect(element).toMatchObject({ type: "audio", sourceType: "upload", mediaId: "m", agentId: "aud" });
		expect(element.params).toMatchObject({ fadeIn: 0.4, fadeOut: 0.4, volume: -3 });
		// No picture: no scale from `size`, no source-audio switch.
		expect(element.params["transform.scaleX"]).toBeUndefined();
		expect(element.isSourceAudioEnabled).toBeUndefined();
		// Speed 2 over 2 s plays 4 s of the file from 3 s.
		expect(element.retime).toMatchObject({ rate: 2 });
		expect(element.trimStart).toBe(Math.round(3 * TICKS_PER_SECOND));
		expect(element.trimEnd).toBe(Math.round(3 * TICKS_PER_SECOND));
	};

	test("is an audio clip of the file in a bundle", () => {
		const { tracks } = buildBundleScenes({
			bundle: { name: "t", width: 1920, height: 1080, assets: [], overlay: [], main: [clip("vid")], audio: [clip("aud", sound)] },
			media: new Map([["clip", media]]),
			sceneId: "main",
		});
		expect(tracks.main.elements[0]).toMatchObject({ type: "video", mediaId: "m" });
		expectSound(tracks.audio[0].elements[0] as never);
	});

	test("is an audio clip of the file inside a compound", () => {
		const content = { main: [clip("vid")], audio: [clip("aud", sound)], elements: [{ ...clip("aud", sound), track: { name: "Music", type: "audio" } }] };
		const { scenes } = buildBundleScenes({
			bundle: { name: "t", width: 1920, height: 1080, assets: [], audio: [], overlay: [], main: [clip("box", { compound: content })] },
			media: new Map([["clip", media]]),
			sceneId: "main",
		});
		const compound = scenes.find((s) => s.kind === "compound");
		expect(compound?.tracks.main.elements[0]).toMatchObject({ type: "video", mediaId: "m" });
		const sounds = (compound?.tracks.audio ?? []).flatMap((t) => t.elements);
		expect(sounds).toHaveLength(2);
		for (const element of sounds) expectSound(element as never);
	});

	const scenesWith = (audio: unknown[] = []) => [{
		id: "main", name: "main", isMain: true, bookmarks: [], createdAt: new Date(0), updatedAt: new Date(0),
		tracks: { main: { id: "t-main", name: "Main", type: "video", muted: false, hidden: false, elements: [] }, overlay: [], audio },
	}] as unknown as TScene[];
	const draft = (scenes: TScene[], ops: unknown[], loaded: Record<string, unknown> = media) => computeAgentDraft({
		scenes, rootSceneId: "main", ripple: false, canvas: { width: 1920, height: 1080 }, fps: { numerator: 30, denominator: 1 },
		ops: ops as never, mediaFor: () => loaded as never,
	});

	test("is an audio clip of the file when a draft adds it", () => {
		const out = draft(scenesWith(), [{ op: "add", track: { name: "Audio", type: "audio" }, element: clip("aud", sound) }]);
		expect(out.results[0]).toMatchObject({ ok: true });
		expectSound(out.scenes[0].tracks.audio[0].elements[0] as never);
	});

	test("goes on the audio track a draft names without a type, and stays there when replaced", () => {
		const added = draft(scenesWith([{ id: "t-a", name: "Audio", type: "audio", muted: false, elements: [] }]), [{ op: "add", track: { name: "Audio" }, element: clip("aud", sound) }]);
		expect(added.results[0]).toMatchObject({ ok: true });
		expect(added.scenes[0].tracks.overlay).toHaveLength(0);
		expectSound(added.scenes[0].tracks.audio[0].elements[0] as never);
		const replaced = draft(added.scenes, [{ op: "replace", match: { agentId: "aud" }, element: { asset: "clip", ...sound } }]);
		expect(replaced.results[0]).toMatchObject({ ok: true });
		expect(replaced.scenes[0].tracks.overlay).toHaveLength(0);
		expect(replaced.scenes[0].tracks.audio[0].id).toBe("t-a");
		expectSound(replaced.scenes[0].tracks.audio[0].elements[0] as never);
		// A video track of the same name: the media decide, as before.
		const both = scenesWith([{ id: "t-a", name: "B-roll", type: "audio", muted: false, elements: [] }]);
		both[0].tracks.overlay.push({ id: "t-v", name: "B-roll", type: "video", muted: true, hidden: false, elements: [] } as never);
		const video = draft(both, [{ op: "add", track: { name: "B-roll" }, element: clip("vid") }]);
		expect(video.scenes[0].tracks.overlay[0].elements[0]).toMatchObject({ type: "video", agentId: "vid" });
	});

	test("is refused when the video has no sound", () => {
		const silent = { ...media, hasAudio: false };
		const out = draft(scenesWith(), [{ op: "add", track: { name: "Audio", type: "audio" }, element: clip("aud", sound) }], silent);
		expect(out.results[0]).toMatchObject({ ok: false, error: expect.stringContaining("the video has no sound") });
		expect(() => buildBundleScenes({
			bundle: { name: "t", width: 1920, height: 1080, assets: [], overlay: [], main: [], audio: [clip("aud", sound)] },
			media: new Map([["clip", silent]]),
			sceneId: "main",
		})).toThrow("aud: the video has no sound the editor can read");
		// replace-media cannot give an audio clip a silent video either.
		const added = draft(scenesWith(), [{ op: "add", track: { name: "Audio", type: "audio" }, element: clip("aud", sound) }]);
		const swap = { op: "replace-media", match: { agentId: "aud" }, toMediaId: "quiet" };
		const swapped = computeAgentDraft({
			scenes: added.scenes, rootSceneId: "main", ripple: false, canvas: { width: 1920, height: 1080 }, fps: { numerator: 30, denominator: 1 },
			ops: [swap] as never, mediaFor: () => ({ ...silent, id: "quiet" }) as never,
		});
		expect(swapped.results[0]).toMatchObject({ ok: false, error: expect.stringContaining("an audio clip needs sound") });
	});

	test("kept on its protected audio track, a request for a video track of that name is reported", () => {
		const added = draft(scenesWith([{ id: "t-a", name: "Audio", type: "audio", muted: false, elements: [] }]), [{ op: "add", track: { name: "Audio" }, element: clip("aud", sound) }]);
		const audio = added.scenes[0].tracks.audio[0];
		audio.elements = audio.elements.map((element) => ({ ...element, humanFields: ["track"] }));
		const out = computeAgentDraft({
			scenes: added.scenes, rootSceneId: "main", ripple: false, canvas: { width: 1920, height: 1080 }, fps: { numerator: 30, denominator: 1 },
			ops: [{ op: "replace", match: { agentId: "aud" }, track: { name: "Audio", type: "video" }, element: { asset: "clip", ...sound } }] as never,
			mediaFor: () => media as never, onConflict: "keep",
		});
		expect(out.results[0]).toMatchObject({ ok: true, kept: ["track"] });
		expect(out.scenes[0].tracks.audio[0].id).toBe("t-a");
		expectSound(out.scenes[0].tracks.audio[0].elements[0] as never);
	});

	test("stays a video clip on a video track", () => {
		const { tracks } = buildBundleScenes({
			bundle: { name: "t", width: 1920, height: 1080, assets: [], audio: [], main: [], overlay: [{ name: "B-roll", type: "video", elements: [clip("vid", { size: [960, 540] })] }] },
			media: new Map([["clip", media]]),
			sceneId: "main",
		});
		expect(tracks.overlay[0].elements[0]).toMatchObject({ type: "video", mediaId: "m", isSourceAudioEnabled: false, params: { "transform.scaleX": 0.5 } });
	});
});
