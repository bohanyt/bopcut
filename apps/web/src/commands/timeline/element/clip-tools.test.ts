import { afterEach, describe, expect, mock, test } from "bun:test";
import type { MediaAsset } from "@/media/types";
import type { TProject } from "@/project/types";
import type { AudioElement, ImageElement, TScene, TimelineElement, UploadAudioElement, VideoElement } from "@/timeline";
import { audio, fixture, getHost, t, video } from "@/timeline/__tests__/compound-fixtures";
import { localizeErrorDetail } from "@/i18n/error-details";
import { createTranslator } from "@/i18n/translate";
import { MODEL_HAS_BONES } from "@/model3d/bones";
import { speedCurve } from "@/retime";

mock.module("@/services/renderer/compositor/wasm-compositor", () => ({ wasmCompositor: {} }));
mock.module("@/services/renderer/gpu-renderer", () => ({
	gpuRenderer: {}, initializeGpuRenderer: async () => {}, isGpuAvailable: () => false,
}));
const { EditorCore } = await import("@/core");
const { CutOutSubjectCommand, ReplaceClipSourceCommand, SeparateVoiceCommand } = await import("@/commands/timeline");
const { clipSourceRange } = await import("./separate-voice");
const { separateClipVoice } = await import("@/editing/separate-voice");
const { cutOutClipSubject } = await import("@/editing/cut-out-subject");
const { characterStage, cutOutClipCharacter, framedArea } = await import("@/editing/cut-out-character");
const { denoiseClip, loadDenoiseAi, resetDenoiseAi, useDenoiseAi } = await import("@/editing/denoise-clip");
const { upscaleClip } = await import("@/editing/upscale-clip");
const { reverseClip } = await import("@/editing/reverse-clip");
const { stabilizeClip } = await import("@/editing/stabilize-clip");
const { findBackground, removeAreaFromClip } = await import("@/editing/remove-area");
const { makeModelFromPicture } = await import("@/editing/make-model");
const { addSkeletonToModel } = await import("@/editing/rig-model");
const { loadClipTool, resetClipTools, useClipToolRuns, useClipTools } = await import("@/editing/clip-tool");
const { isSeparatedAudioOf } = await import("@/timeline/audio-separation");
const { updateElementInSceneTracks } = await import("@/timeline/track-element-update");

function setup(clip: TimelineElement, onMain: boolean, music?: TimelineElement, overlay: TimelineElement[] = []) {
	EditorCore.reset();
	const editor = EditorCore.getInstance();
	editor.save.stop();
	const scenes: TScene[] = fixture();
	const host = getHost(scenes);
	host.tracks.overlay = overlay.map((element) => ({ id: `t-${element.id}`, name: element.name, type: element.type, muted: false, hidden: false, elements: [element] }) as never);
	host.tracks.main.elements = onMain ? [clip as VideoElement] : [];
	host.tracks.audio = onMain ? [] : [{ id: "t-voice", name: "Voice", type: "audio", muted: false, elements: [clip] } as never];
	if (music) host.tracks.audio.push({ id: "t-music", name: "Music", type: "audio", muted: false, elements: [music] } as never);
	editor.project.setActiveProject({
		project: {
			metadata: { id: "p", name: "p", createdAt: new Date(0), updatedAt: new Date(0) },
			scenes, currentSceneId: "main",
			settings: { fps: { numerator: 30, denominator: 1 }, canvasSize: { width: 1920, height: 1080 } },
		} as unknown as TProject,
	});
	editor.scenes.setScenes({ scenes, activeSceneId: "main" });
	return editor;
}

const tracks = () => EditorCore.getInstance().scenes.getActiveScene().tracks;
const all = () => [...tracks().overlay, tracks().main, ...tracks().audio].flatMap((track): TimelineElement[] => track.elements);
const parts = [{ mediaId: "media-v", name: "take · voice", duration: t(10) }, { mediaId: "media-b", name: "take · background", duration: t(10) }] as const;

afterEach(() => EditorCore.reset());

describe("Separate voice", () => {
	test("lays the voice and the background under an audio clip, lined up with it, and mutes the clip; one Undo takes it all back", () => {
		// The clip plays 2..12 s of a 20 s recording at 5..15 s, with a fade and its volume.
		const clip = { ...audio("take", 5, 10, -3), trimStart: t(2), trimEnd: t(8), sourceDuration: t(20), params: { volume: -3, fadeIn: 0.2 } } as UploadAudioElement;
		const editor = setup(clip, false, audio("music", 20, 10));
		expect(clipSourceRange(clip)).toEqual({ start: t(2), span: t(10) });
		editor.command.execute({ command: new SeparateVoiceCommand({ trackId: "t-voice", elementId: "take", parts: [parts[0], parts[1]] }) });
		const added = all().filter((element) => element.id !== "take" && element.id !== "music") as AudioElement[];
		expect(added.map((element) => ({ ...element, id: "" }))).toEqual(parts.map((part) => expect.objectContaining({
			type: "audio", sourceType: "upload", mediaId: part.mediaId, name: part.name,
			startTime: t(5), duration: t(10), trimStart: t(0), trimEnd: t(0), sourceDuration: t(10),
			params: { volume: -3, muted: false, fadeIn: 0.2 },
		})));
		// Each part on a new track of its own, right below the clip's (the music track has room, but it is not used).
		expect(tracks().audio.map((track) => track.elements.map((element) => element.name))).toEqual([["take"], ["take · voice"], ["take · background"], ["music"]]);
		expect(all().find((element) => element.id === "take")?.params.muted).toBe(true);
		editor.command.undo();
		expect(all().map((element) => element.id)).toEqual(["take", "music"]);
		expect(all()[0].params.muted).toBeUndefined();
	});

	test("a video clip's own sound: the parts keep its speed and the video is muted", () => {
		// At double speed, 5 s on the timeline play 10 s of the source.
		const clip = { ...video("cam", 0, 5), sourceDuration: t(10), retime: { rate: 2, maintainPitch: true } } as VideoElement;
		const editor = setup(clip, true);
		expect(clipSourceRange(clip).span).toBe(t(10));
		editor.command.execute({ command: new SeparateVoiceCommand({ trackId: "t-main", elementId: "cam", parts: [parts[0], { ...parts[1], duration: t(10.05) }] }) });
		const [voice, background] = tracks().audio.flatMap((track) => track.elements) as AudioElement[];
		expect(voice).toMatchObject({ mediaId: "media-v", startTime: t(0), duration: t(5), trimStart: t(0), trimEnd: t(0), retime: { rate: 2, maintainPitch: true } });
		// A part a little longer than the range: the rest is trimmed off its end.
		expect(background).toMatchObject({ mediaId: "media-b", trimEnd: t(0.05), sourceDuration: t(10.05) });
		expect(tracks().main.elements[0].params.muted).toBe(true);
	});

	test("does nothing when the clip is gone", () => {
		const editor = setup(audio("take", 0, 4), false);
		editor.command.execute({ command: new SeparateVoiceCommand({ trackId: "t-voice", elementId: "missing", parts: [parts[0], parts[1]] }) });
		expect(all().map((element) => element.id)).toEqual(["take"]);
	});
});

describe("Separate voice from the editor", () => {
	afterEach(() => resetClipTools());
	const names = () => tracks().audio.map((track) => track.elements.map((element) => element.name));

	test("asks the server once per page whether it can separate voices or cut out subjects", async () => {
		const calls: string[] = [];
		const answering = (async (url: string) => {
			calls.push(url);
			return Response.json({ available: true });
		}) as unknown as typeof fetch;
		await Promise.all([loadClipTool("separate", answering), loadClipTool("separate", answering)]);
		await loadClipTool("separate", answering);
		expect(calls).toEqual(["/api/agent/separate"]);
		expect(useClipTools.getState()).toEqual({ separate: true, cutout: null, upscale: null, model3d: null, rig: null });
		await loadClipTool("cutout", (async () => {
			throw new Error("offline");
		}) as unknown as typeof fetch);
		expect(useClipTools.getState()).toEqual({ separate: true, cutout: false, upscale: null, model3d: null, rig: null });
	});

	/** An editor with the clip on an audio track, a stand-in Media import and a server that `answer`s the separation. */
	function separating(answer: () => Response) {
		const clip = { ...audio("take", 5, 10), trimStart: t(2), trimEnd: t(8), sourceDuration: t(20) } as AudioElement;
		const editor = setup(clip, false);
		const imported: string[] = [];
		editor.media.importFile = (async ({ file, name }: { file: File; name?: string }) => {
			imported.push(`${file.name} | ${name}`);
			return { id: `imported-${imported.length}`, duration: 10 } as MediaAsset;
		}) as unknown as typeof editor.media.importFile;
		const sent: unknown[] = [];
		const fetchImpl = (async (url: string, init?: RequestInit) => {
			if (url !== "/api/agent/separate") return new Response(new Uint8Array(8));
			sent.push(JSON.parse(String(init?.body)));
			return answer();
		}) as unknown as typeof fetch;
		const run = () => separateClipVoice({ editor, clip: { trackId: "t-voice", elementId: "take" }, fetchImpl });
		return { editor, imported, sent, run };
	}
	const parts = () => Response.json({ voice: "separated/clip-1.voice.wav", background: "separated/clip-1.background.wav", duration: 10 });

	test("sends the clip's source range, brings both parts into Media and lays them under the clip", async () => {
		const { imported, sent, run } = separating(parts);
		await run();
		expect(sent).toEqual([{ projectId: "p", mediaId: "media-take", start: 2, end: 12 }]);
		expect(imported).toEqual(["take voice.wav | take · voice", "take background.wav | take · background"]);
		expect(names()).toEqual([["take"], ["take · voice"], ["take · background"]]);
		expect(all().filter((element) => element.id !== "take").map((element) => (element as UploadAudioElement).mediaId)).toEqual(["imported-1", "imported-2"]);
	});

	test("a clip trimmed meanwhile keeps the parts in Media only; a failed separation changes nothing", async () => {
		const trimmed = separating(() => {
			trimmed.editor.timeline.updateTracks(updateElementInSceneTracks({
				tracks: tracks(), trackId: "t-voice", elementId: "take", update: (clip) => ({ ...clip, trimStart: t(3) }) as TimelineElement,
			}));
			return parts();
		});
		await trimmed.run();
		expect(trimmed.imported).toHaveLength(2);
		expect(names()).toEqual([["take"]]);
		expect(all()[0].params.muted).toBeUndefined();

		const failed = separating(() => Response.json({ error: "The voice separation command failed: model weights missing" }, { status: 400 }));
		await failed.run();
		expect(failed.imported).toEqual([]);
		expect(names()).toEqual([["take"]]);
	});
});

describe("Reduce noise from the editor", () => {
	test("sends the clip's source range and the strength, brings the clean sound into Media and lays it under the muted clip", async () => {
		const clip = { ...audio("take", 5, 10, -3), trimStart: t(2), trimEnd: t(8), sourceDuration: t(20), params: { volume: -3, compOn: true } } as UploadAudioElement;
		const editor = setup(clip, false);
		const imported: string[] = [];
		editor.media.importFile = (async ({ file, name }: { file: File; name?: string }) => {
			imported.push(`${file.name} | ${file.type} | ${name}`);
			return { id: "imported-clean", duration: 10 } as MediaAsset;
		}) as unknown as typeof editor.media.importFile;
		const sent: unknown[] = [];
		const fetched: string[] = [];
		const fetchImpl = (async (url: string, init?: RequestInit) => {
			fetched.push(url);
			if (url !== "/api/agent/denoise") return new Response(new Uint8Array(8));
			sent.push(JSON.parse(String(init?.body)));
			return Response.json({ denoised: "denoised/clip-1-strong.wav", duration: 10, noise: { start: 3, end: 3.5, level: -52 } });
		}) as unknown as typeof fetch;
		await denoiseClip({ editor, clip: { trackId: "t-voice", elementId: "take" }, strength: "strong", fetchImpl });
		expect(sent).toEqual([{ projectId: "p", mediaId: "media-take", start: 2, end: 12, strength: "strong" }]);
		expect(fetched[1]).toBe("/api/agent/file?p=denoised%2Fclip-1-strong.wav");
		expect(imported).toEqual(["take less noise (Strong).wav | audio/wav | take · less noise (Strong)"]);
		// One track under the clip, with its timing, volume and audio effects; the clip is muted.
		expect(tracks().audio.map((track) => track.elements.map((element) => element.name))).toEqual([["take"], ["take · less noise (Strong)"]]);
		const [original, clean] = all() as UploadAudioElement[];
		expect(original.params.muted).toBe(true);
		expect(clean).toMatchObject({ mediaId: "imported-clean", startTime: t(5), duration: t(10), trimStart: t(0), params: { volume: -3, compOn: true, muted: false } });
		editor.command.undo();
		expect(all().map((element) => element.id)).toEqual(["take"]);
		expect(all()[0].params.muted).toBeUndefined();
	});

	test("one tool at a time per clip: a second click while one runs starts nothing", async () => {
		const clip = { ...audio("take", 5, 10), trimStart: t(2), trimEnd: t(8), sourceDuration: t(20) } as UploadAudioElement;
		const editor = setup(clip, false);
		editor.media.importFile = (async () => ({ id: "imported-clean", duration: 10 }) as MediaAsset) as unknown as typeof editor.media.importFile;
		let answer!: () => void;
		const answered = new Promise<void>((resolve) => { answer = resolve; });
		const posted: string[] = [];
		const fetchImpl = (async (url: string) => {
			if (!url.startsWith("/api/agent/denoise") && !url.startsWith("/api/agent/separate")) return new Response(new Uint8Array(8));
			posted.push(url);
			await answered;
			return Response.json({ denoised: "denoised/clip-1-light.wav", duration: 10, noise: null });
		}) as unknown as typeof fetch;
		const ref = { trackId: "t-voice", elementId: "take" };
		const first = denoiseClip({ editor, clip: ref, strength: "light", fetchImpl });
		expect(useClipToolRuns.getState().running).toEqual(["take"]);
		await denoiseClip({ editor, clip: ref, strength: "strong", fetchImpl });
		await separateClipVoice({ editor, clip: ref, fetchImpl });
		answer();
		await first;
		expect(posted).toEqual(["/api/agent/denoise"]);
		expect(tracks().audio.map((track) => track.elements.length)).toEqual([1, 1]);
		expect(useClipToolRuns.getState().running).toEqual([]);
	});

	test("AI (voice): offered only when the server says it has a voice model (asked once), and sent as the strength", async () => {
		resetDenoiseAi();
		const asked: string[] = [];
		const answering = (ai: unknown) => (async (url: string) => {
			asked.push(url);
			return Response.json({ available: true, ai });
		}) as unknown as typeof fetch;
		await Promise.all([loadDenoiseAi(answering(true)), loadDenoiseAi(answering(true))]);
		expect(asked).toEqual(["/api/agent/denoise"]);
		expect(useDenoiseAi.getState().available).toBe(true);
		resetDenoiseAi();
		await loadDenoiseAi(answering(false));
		expect(useDenoiseAi.getState().available).toBe(false);
		resetDenoiseAi();
		await loadDenoiseAi((async () => new Response("down", { status: 503 })) as unknown as typeof fetch);
		expect(useDenoiseAi.getState().available).toBe(false);
		resetDenoiseAi();

		const clip = { ...audio("take", 5, 10), trimStart: t(2), trimEnd: t(8), sourceDuration: t(20) } as UploadAudioElement;
		const editor = setup(clip, false);
		const imported: string[] = [];
		editor.media.importFile = (async ({ file, name }: { file: File; name?: string }) => {
			imported.push(`${file.name} | ${name}`);
			return { id: "imported-clean", duration: 10 } as MediaAsset;
		}) as unknown as typeof editor.media.importFile;
		const sent: unknown[] = [];
		const fetchImpl = (async (url: string, init?: RequestInit) => {
			if (url !== "/api/agent/denoise") return new Response(new Uint8Array(8));
			sent.push(JSON.parse(String(init?.body)));
			return Response.json({ denoised: "denoised/clip-1-ai.wav", duration: 10, noise: null, delay: 0.02 });
		}) as unknown as typeof fetch;
		await denoiseClip({ editor, clip: { trackId: "t-voice", elementId: "take" }, strength: "ai", fetchImpl });
		expect(sent).toEqual([{ projectId: "p", mediaId: "media-take", start: 2, end: 12, strength: "ai" }]);
		expect(imported).toEqual(["take less noise (AI).wav | take · less noise (AI)"]);
	});
});

describe("Cut out subject", () => {
	const key = (id: string, time: number, value: number) => ({ id, time: t(time), value, segmentToNext: "linear" as const, tangentMode: "flat" as const });
	const subject = { mediaId: "media-cut", name: "cam · subject", duration: t(10) };

	test("lays the cutout on a new track right above the clip, as a copy of it that plays the cutout; one Undo takes it back", () => {
		// At double speed, 5 s on the timeline play 2..12 s of a 20 s recording, with a fade-in key and an effect.
		const clip = {
			...video("cam", 3, 5), trimStart: t(2), trimEnd: t(8), sourceDuration: t(20), retime: { rate: 2, maintainPitch: true },
			params: { opacity: 1, scale: 1.4 }, effects: [{ id: "fx", type: "blur", params: {} }], animations: { opacity: { keys: [key("a", 0, 0), key("b", 1, 1)] } },
			agentId: "cam-1", locked: true,
		} as unknown as VideoElement;
		const editor = setup(clip, true, undefined, [{ ...clip, id: "title", type: "text", name: "Title" } as unknown as TimelineElement]);
		editor.command.execute({ command: new CutOutSubjectCommand({ trackId: "t-main", elementId: "cam", cutout: subject }) });
		// Above the main track, below the title.
		expect(tracks().overlay.map((track) => track.elements.map((element) => element.name))).toEqual([["Title"], ["cam · subject"]]);
		const cutout = tracks().overlay[1].elements[0] as VideoElement;
		expect(cutout).toMatchObject({
			type: "video", mediaId: "media-cut", startTime: t(3), duration: t(5), trimStart: t(0), trimEnd: t(0), sourceDuration: t(10),
			retime: { rate: 2, maintainPitch: true }, params: { opacity: 1, scale: 1.4 }, effects: [{ id: "fx", type: "blur" }], isSourceAudioEnabled: false,
		});
		expect(cutout.id).not.toBe("cam");
		// Its own keyframes, at the same times; not the clip's agent id or lock.
		const keys = ((cutout.animations?.opacity as { keys?: { id: string; time: unknown; value: unknown }[] } | undefined)?.keys) ?? [];
		expect(keys.map((each) => [each.time, each.value])).toEqual([[t(0), 0], [t(1), 1]]);
		expect(keys.map((each) => each.id)).not.toContain("a");
		expect(cutout).not.toHaveProperty("agentId");
		expect(cutout).not.toHaveProperty("locked");
		expect(tracks().main.elements.map((element) => element.id)).toEqual(["cam"]);
		editor.command.undo();
		expect(tracks().overlay.map((track) => track.elements.map((element) => element.name))).toEqual([["Title"]]);
	});

	test("the cutout of a clip with a speed ramp changes speed with it", () => {
		const retime = { rate: 1, points: [{ time: t(61), rate: 1 }, { time: t(62), rate: 0.25 }] };
		const clip = { ...video("cam", 0, 4), trimStart: t(60), trimEnd: t(20), sourceDuration: t(90), retime } as unknown as VideoElement;
		const editor = setup(clip, true);
		editor.command.execute({ command: new CutOutSubjectCommand({ trackId: "t-main", elementId: "cam", cutout: subject }) });
		expect(tracks().overlay[0].elements[0]).toMatchObject({ trimStart: t(0), retime: { rate: 1, points: [{ time: t(1), rate: 1 }, { time: t(2), rate: 0.25 }] } });
	});

	test("a clip on an overlay track gets the cutout right above its own track; a longer cutout is trimmed at its end", () => {
		const clip = { ...video("cam", 0, 4), sourceDuration: t(4) } as VideoElement;
		const editor = setup(audio("music", 0, 4), false, undefined, [{ ...clip, id: "title", type: "text", name: "Title" } as unknown as TimelineElement, clip]);
		editor.command.execute({ command: new CutOutSubjectCommand({ trackId: "t-cam", elementId: "cam", cutout: { ...subject, duration: t(4.04) } }) });
		expect(tracks().overlay.map((track) => track.elements.map((element) => element.name))).toEqual([["Title"], ["cam · subject"], ["cam"]]);
		expect(tracks().overlay[1].elements[0]).toMatchObject({ trimEnd: t(0.04), sourceDuration: t(4.04), duration: t(4) });
	});

	test("a picture is sent whole, and its cutout, a PNG, goes right above it as a copy of the clip", async () => {
		const picture = { ...video("photo", 1, 3), type: "image", mediaId: "media-photo", params: { opacity: 1, scale: 1.2 }, agentId: "photo-1" } as unknown as TimelineElement;
		const editor = setup(audio("music", 0, 4), false, undefined, [picture]);
		const imported: string[] = [];
		editor.media.importFile = (async ({ file, name }: { file: File; name?: string }) => {
			imported.push(`${file.name} | ${file.type} | ${name}`);
			return { id: "imported-cut" } as MediaAsset;
		}) as unknown as typeof editor.media.importFile;
		const sent: unknown[] = [];
		const fetchImpl = (async (url: string, init?: RequestInit) => {
			if (url !== "/api/agent/cutout") return new Response(new Uint8Array(8));
			sent.push(JSON.parse(String(init?.body)));
			return Response.json({ cutout: "cutouts/clip-2.png", width: 800, height: 600 });
		}) as unknown as typeof fetch;
		await cutOutClipSubject({ editor, clip: { trackId: "t-photo", elementId: "photo" }, fetchImpl });
		expect(sent).toEqual([{ projectId: "p", mediaId: "media-photo" }]);
		expect(imported).toEqual(["photo cutout.png | image/png | photo · cutout"]);
		expect(tracks().overlay.map((track) => track.elements.map((element) => element.name))).toEqual([["photo · cutout"], ["photo"]]);
		const cutout = tracks().overlay[0].elements[0];
		expect(cutout).toMatchObject({ type: "image", mediaId: "imported-cut", startTime: t(1), duration: t(3), params: { opacity: 1, scale: 1.2 } });
		expect(cutout).not.toHaveProperty("agentId");
		editor.command.undo();
		expect(tracks().overlay.map((track) => track.elements.map((element) => element.name))).toEqual([["photo"]]);
	});

	test("only clips with a picture, and a clip that is gone does nothing", () => {
		const editor = setup(audio("take", 0, 4), false);
		for (const elementId of ["take", "missing"]) {
			editor.command.execute({ command: new CutOutSubjectCommand({ trackId: "t-voice", elementId, cutout: subject }) });
		}
		expect(all().map((element) => element.id)).toEqual(["take"]);
	});

	test("from the editor: sends the clip's source range, brings the cutout into Media and lays it above the clip", async () => {
		const clip = { ...video("cam", 3, 5), trimStart: t(2), trimEnd: t(13), sourceDuration: t(20) } as VideoElement;
		const editor = setup(clip, true);
		const imported: string[] = [];
		editor.media.importFile = (async ({ file, name }: { file: File; name?: string }) => {
			imported.push(`${file.name} | ${file.type} | ${name}`);
			return { id: "imported-cut", duration: 5 } as MediaAsset;
		}) as unknown as typeof editor.media.importFile;
		const sent: unknown[] = [];
		const fetched: string[] = [];
		const fetchImpl = (async (url: string, init?: RequestInit) => {
			fetched.push(url);
			if (url !== "/api/agent/cutout") return new Response(new Uint8Array(8));
			sent.push(JSON.parse(String(init?.body)));
			return Response.json({ cutout: "cutouts/clip-1.webm", duration: 5 });
		}) as unknown as typeof fetch;
		await cutOutClipSubject({ editor, clip: { trackId: "t-main", elementId: "cam" }, fetchImpl });
		expect(sent).toEqual([{ projectId: "p", mediaId: "media-cam", start: 2, end: 7 }]);
		expect(fetched[1]).toBe("/api/agent/file?p=cutouts%2Fclip-1.webm");
		expect(imported).toEqual(["cam cutout.webm | video/webm | cam · cutout"]);
		expect(tracks().overlay.map((track) => track.elements.map((element) => (element as VideoElement).mediaId))).toEqual([["imported-cut"]]);
	});
});

describe("Cut out character from the editor", () => {
	test("sends the clip's source range with the run's id, asks how far that run is, and lays the cutout above the clip", async () => {
		const clip = { ...video("cam", 3, 5), trimStart: t(2), trimEnd: t(13), sourceDuration: t(20) } as VideoElement;
		const editor = setup(clip, true);
		editor.media.importFile = (async () => ({ id: "imported-cut", duration: 5 }) as MediaAsset) as unknown as typeof editor.media.importFile;
		const sent: Record<string, unknown>[] = [], followed: string[] = [];
		let done: () => void = () => {};
		const working = new Promise<void>((resolve) => { done = resolve; });
		const fetchImpl = (async (url: string, init?: RequestInit) => {
			if (url.startsWith("/api/agent/character?run=")) {
				followed.push(url.split("=")[1]);
				if (followed.length === 2) done();
				return Response.json({ stage: "cutting out (40%)" });
			}
			if (url !== "/api/agent/character") return new Response(new Uint8Array(8));
			sent.push(JSON.parse(String(init?.body)));
			await working;
			return Response.json({ cutout: "cutouts/clip-1-character.webm", duration: 5 });
		}) as unknown as typeof fetch;
		await cutOutClipCharacter({ editor, clip: { trackId: "t-main", elementId: "cam" }, fetchImpl, everyMs: 1 });
		expect(sent).toEqual([{ run: expect.any(String), projectId: "p", mediaId: "media-cam", start: 2, end: 7 }]);
		expect(new Set(followed)).toEqual(new Set([String(sent[0].run)]));
		expect(tracks().overlay.map((track) => track.elements.map((element) => (element as VideoElement).mediaId))).toEqual([["imported-cut"]]);
		// Nothing is asked once the server has answered.
		const asked = followed.length;
		await new Promise((resolve) => setTimeout(resolve, 10));
		expect(followed.length).toBe(asked);
	});

	test("why it failed is said in the person's language", async () => {
		const { localizeErrorDetail } = await import("@/i18n/error-details");
		const { MAX_CHARACTER_SECONDS, MAX_FOLLOW_SECONDS } = await import("@/agent/character-cutout");
		const id = createTranslator("id");
		for (const [start, seconds] of [["Cut a character out of", MAX_CHARACTER_SECONDS], ["Follow a character through", MAX_FOLLOW_SECONDS]] as const) {
			expect(localizeErrorDetail(`${start} at most ${seconds / 60} minutes at a time: pass start and end.`, id)).toStartWith(`Paling lama ${seconds / 60} menit`);
		}
	});

	test("a picked character is sent as the box and the moment in the file, kept inside the clip", async () => {
		const clip = { ...video("cam", 3, 5), trimStart: t(2), trimEnd: t(13), sourceDuration: t(20) } as VideoElement, area = { x: 0.2, y: 0.1, width: 0.3, height: 0.8 };
		const sent: Record<string, unknown>[] = [];
		const fetchImpl = (async (url: string, init?: RequestInit) => {
			if (url === "/api/agent/character") sent.push(JSON.parse(String(init?.body)));
			return Response.json({ error: "enough" }, { status: 400 });
		}) as unknown as typeof fetch;
		for (const at of [4.5, 9]) await cutOutClipCharacter({ editor: setup(clip, true), clip: { trackId: "t-main", elementId: "cam" }, picked: { area, at }, fetchImpl });
		expect(sent.map(({ area: box, at, start, end }) => ({ box, at, start, end }))).toEqual([{ box: area, at: 4.5, start: 2, end: 7 }, { box: area, at: 7, start: 2, end: 7 }]);
	});

	test("a clip framed by a rectangle mask sends that part of its picture", () => {
		const box = { centerX: 0.35, centerY: 0.3, width: 0.3, height: 0.4, rotation: 0, scale: 1, feather: 0, inverted: false, strokeColor: "#fff", strokeWidth: 0, strokeAlign: "inside" };
		const framed = (params: object = {}, more: object = {}) => framedArea({ ...video("cam", 0, 5), masks: [{ id: "m", type: "rectangle", params: { ...box, ...params } }], ...more } as VideoElement);
		const area = framed()!;
		expect([area.x, area.y, area.width, area.height].map((part) => Math.round(part * 1000) / 1000)).toEqual([0.7, 0.6, 0.3, 0.4]);
		// A window past the picture's edge ends there.
		expect(framed({ centerX: 0.5 })!.width).toBeCloseTo(0.15);
		const facecam = { x: 0.1, y: 0.2, width: 0.3, height: 0.3 };
		expect(framed({ canvasLocked: true }, { reframe: { facecam } })).toEqual(facecam);
		for (const other of [framed({ canvasLocked: true }), framed({ rotation: 20 }), framed({ inverted: true }), framedArea(video("cam", 0, 5))]) expect(other).toBeUndefined();
	});

	test("the notice says how far the download and the cutout are, in the person's language", () => {
		const id = createTranslator("id");
		expect(characterStage("downloading the model, once (42 of 176 MB)", "cam", id)).toBe("Mengunduh model pemotong, sekali ini saja: 42 dari 176 MB");
		expect(characterStage("cutting out (40%)", "cam", id)).toBe("Memotong karakter dari cam: 40%");
		expect(characterStage("putting the cutout together", "cam", id)).toStartWith("Hampir selesai");
		expect(characterStage("opening the hidden browser", "cam", id)).toBeNull();
	});
});

describe("Upscale from the editor", () => {
	/** A server that upscales whatever it is sent, recording what it was sent. */
	function upscaler(answer: Record<string, unknown>) {
		const sent: unknown[] = [];
		const fetched: string[] = [];
		const fetchImpl = (async (url: string, init?: RequestInit) => {
			fetched.push(url);
			if (url !== "/api/agent/upscale") return new Response(new Uint8Array(8));
			sent.push(JSON.parse(String(init?.body)));
			return Response.json(answer);
		}) as unknown as typeof fetch;
		return { sent, fetched, fetchImpl };
	}
	const importing = (editor: ReturnType<typeof EditorCore.getInstance>, duration?: number) => {
		const imported: string[] = [];
		editor.media.importFile = (async ({ file, name }: { file: File; name?: string }) => {
			imported.push(`${file.name} | ${file.type} | ${name}`);
			return { id: "sharp", ...(duration !== undefined && { duration }) } as MediaAsset;
		}) as unknown as typeof editor.media.importFile;
		return imported;
	};

	test("sends the clip's range with a second on each side, and the clip plays the same range of the upscaled file; one Undo takes it back", async () => {
		const clip = { ...video("cam", 5, 4), trimStart: t(3), trimEnd: t(13), sourceDuration: t(20), params: { opacity: 0.5 } } as unknown as VideoElement;
		const editor = setup(clip, true);
		const imported = importing(editor, 6);
		const { sent, fetched, fetchImpl } = upscaler({ upscaled: "upscaled/clip-1-x4.mp4", duration: 6 });
		await upscaleClip({ editor, clip: { trackId: tracks().main.id, elementId: "cam" }, scale: 4, fetchImpl });
		expect(sent).toEqual([{ scale: 4, projectId: "p", mediaId: "media-cam", start: 2, end: 8 }]);
		expect(fetched[1]).toBe("/api/agent/file?p=upscaled%2Fclip-1-x4.mp4");
		expect(imported).toEqual(["cam upscaled 4×.mp4 | video/mp4 | cam · upscaled 4×"]);
		expect(all()).toHaveLength(1);
		expect(all()[0]).toMatchObject({ id: "cam", mediaId: "sharp", startTime: t(5), duration: t(4), trimStart: t(1), trimEnd: t(1), sourceDuration: t(6), params: { opacity: 0.5 } });
		editor.command.undo();
		expect(all()[0]).toMatchObject({ mediaId: "media-cam", trimStart: t(3), trimEnd: t(13), sourceDuration: t(20) });
	});

	test("near the start of its file, the clip keeps what the file has before it", async () => {
		const clip = { ...video("cam", 0, 2), trimStart: t(0.5), trimEnd: t(7.5), sourceDuration: t(10) } as unknown as VideoElement;
		const editor = setup(clip, true);
		importing(editor, 3.5);
		const { sent, fetchImpl } = upscaler({ upscaled: "upscaled/clip-2-x2.mp4", duration: 3.5 });
		await upscaleClip({ editor, clip: { trackId: tracks().main.id, elementId: "cam" }, scale: 2, fetchImpl });
		expect(sent).toEqual([{ scale: 2, projectId: "p", mediaId: "media-cam", start: 0, end: 3.5 }]);
		expect(all()[0]).toMatchObject({ mediaId: "sharp", trimStart: t(0.5), trimEnd: t(1), sourceDuration: t(3.5) });
	});

	test("a picture is sent whole and the clip shows the upscaled PNG", async () => {
		const picture = { ...video("logo", 1, 3), type: "image", mediaId: "media-logo" } as unknown as TimelineElement;
		const editor = setup(audio("music", 0, 4), false, undefined, [picture]);
		const imported = importing(editor);
		const { sent, fetchImpl } = upscaler({ upscaled: "upscaled/clip-3-x2.png", width: 400, height: 400 });
		await upscaleClip({ editor, clip: { trackId: "t-logo", elementId: "logo" }, scale: 2, fetchImpl });
		expect(sent).toEqual([{ scale: 2, projectId: "p", mediaId: "media-logo" }]);
		expect(imported).toEqual(["logo upscaled 2×.png | image/png | logo · upscaled 2×"]);
		expect(tracks().overlay[0].elements[0]).toMatchObject({ id: "logo", mediaId: "sharp", startTime: t(1), duration: t(3) });
		editor.command.undo();
		expect((tracks().overlay[0].elements[0] as ImageElement).mediaId).toBe("media-logo");
	});

	test("a clip trimmed while it is upscaled keeps its source; the file stays in Media", async () => {
		const clip = { ...video("cam", 0, 4), trimStart: t(2), trimEnd: t(4), sourceDuration: t(10) } as unknown as VideoElement;
		const editor = setup(clip, true);
		const imported = importing(editor, 8);
		const fetchImpl = (async (url: string) => {
			if (url !== "/api/agent/upscale") return new Response(new Uint8Array(8));
			editor.timeline.updateTracks(updateElementInSceneTracks({
				tracks: tracks(), trackId: tracks().main.id, elementId: "cam", update: (element) => ({ ...element, trimStart: t(2.5) }) as TimelineElement,
			}));
			return Response.json({ upscaled: "upscaled/clip-4-x2.mp4", duration: 8 });
		}) as unknown as typeof fetch;
		await upscaleClip({ editor, clip: { trackId: tracks().main.id, elementId: "cam" }, scale: 2, fetchImpl });
		expect(imported).toHaveLength(1);
		expect(all()[0]).toMatchObject({ mediaId: "media-cam", trimStart: t(2.5) });
	});
});

describe("Reverse from the editor (#1985)", () => {
	function reverser(answer: Record<string, unknown>) {
		const sent: unknown[] = [];
		const fetchImpl = (async (url: string, init?: RequestInit) => {
			if (url !== "/api/agent/reverse") return new Response(new Uint8Array(8));
			sent.push(JSON.parse(String(init?.body)));
			return Response.json(answer);
		}) as unknown as typeof fetch;
		return { sent, fetchImpl };
	}
	const importing = (editor: ReturnType<typeof EditorCore.getInstance>, duration: number) => {
		const imported: string[] = [];
		editor.media.importFile = (async ({ file, name }: { file: File; name?: string }) => {
			imported.push(`${file.name} | ${file.type} | ${name}`);
			return { id: "backwards", duration } as MediaAsset;
		}) as unknown as typeof editor.media.importFile;
		return imported;
	};

	test("the clip plays its own frames backwards from the reversed file, with its timing and effects; one Undo brings the original trim back", async () => {
		// 3..7 s of a 20 s file: 2..8 s is reversed, so the clip's last frame (7 s) is 1 s into the file.
		const clip = { ...video("cam", 5, 4), trimStart: t(3), trimEnd: t(13), sourceDuration: t(20), params: { opacity: 0.5 } } as unknown as VideoElement;
		const editor = setup(clip, true);
		const imported = importing(editor, 6);
		const { sent, fetchImpl } = reverser({ reversed: "reversed/clip-1.mp4", duration: 6 });
		await reverseClip({ editor, clip: { trackId: tracks().main.id, elementId: "cam" }, fetchImpl });
		expect(sent).toEqual([{ projectId: "p", mediaId: "media-cam", start: 2, end: 8 }]);
		expect(imported).toEqual(["cam reversed.mp4 | video/mp4 | cam · reversed"]);
		expect(all()[0]).toMatchObject({ id: "cam", mediaId: "backwards", startTime: t(5), duration: t(4), trimStart: t(1), trimEnd: t(1), sourceDuration: t(6), params: { opacity: 0.5 } });
		editor.command.undo();
		expect(all()[0]).toMatchObject({ mediaId: "media-cam", trimStart: t(3), trimEnd: t(13), sourceDuration: t(20) });
	});

	test("near the start of its file, the spare second is only after the clip, so backwards it is before it", async () => {
		// 0.5..2.5 s of a 10 s file: 0..3.5 s is reversed; 2.5 s is 1 s into it, 0.5 s is 3 s into it.
		const clip = { ...video("cam", 0, 2), trimStart: t(0.5), trimEnd: t(7.5), sourceDuration: t(10) } as unknown as VideoElement;
		const editor = setup(clip, true);
		importing(editor, 3.5);
		const { sent, fetchImpl } = reverser({ reversed: "reversed/clip-2.mp4", duration: 3.5 });
		await reverseClip({ editor, clip: { trackId: tracks().main.id, elementId: "cam" }, fetchImpl });
		expect(sent).toEqual([{ projectId: "p", mediaId: "media-cam", start: 0, end: 3.5 }]);
		expect(all()[0]).toMatchObject({ mediaId: "backwards", trimStart: t(1), trimEnd: t(0.5), sourceDuration: t(3.5) });
	});

	test("a speed ramp stays on its pictures: the clip shows each old moment at the mirrored time", async () => {
		// 60..64 s of a 90 s file with a slow part at 61..63 s; 59..65 s is reversed.
		const points = [{ time: t(61), rate: 1 }, { time: t(62), rate: 0.25, easing: "hold" as const }, { time: t(62.5), rate: 2, easing: "linear" as const }, { time: t(63), rate: 1 }];
		const retime = { rate: 1, points };
		const duration = Math.round(speedCurve({ retime, trimStart: t(60) }).clipAt(t(4)));
		const clip = { ...video("cam", 0, 1), duration, trimStart: t(60), trimEnd: t(26), sourceDuration: t(90), retime } as unknown as VideoElement;
		const editor = setup(clip, true);
		importing(editor, 6);
		const { fetchImpl } = reverser({ reversed: "reversed/clip-3.mp4", duration: 6 });
		await reverseClip({ editor, clip: { trackId: tracks().main.id, elementId: "cam" }, fetchImpl });
		const reversed = all()[0] as VideoElement;
		expect(reversed).toMatchObject({ mediaId: "backwards", trimStart: t(1), trimEnd: t(1), duration });
		const was = speedCurve({ retime, trimStart: t(60) });
		const now = speedCurve({ retime: reversed.retime, trimStart: reversed.trimStart });
		for (let step = 0; step <= 20; step++) {
			const at = (duration * step) / 20;
			const oldMoment = t(60) + was.sourceAt(duration - at);
			expect(Math.abs(t(65) - (reversed.trimStart + now.sourceAt(at)) - oldMoment)).toBeLessThan(t(1 / 30));
		}
	});
});

describe("Stabilize from the editor (#1986)", () => {
	test("the clip plays the steadier copy of its range with its timing and effects; the strength and crop go to the server; one Undo brings the original back", async () => {
		// 3..7 s of a 20 s file: 2..8 s is steadied, so the clip starts 1 s into the file.
		const clip = { ...video("cam", 5, 4), trimStart: t(3), trimEnd: t(13), sourceDuration: t(20), params: { opacity: 0.5 } } as unknown as VideoElement;
		const editor = setup(clip, true);
		const imported: string[] = [];
		editor.media.importFile = (async ({ file, name }: { file: File; name?: string }) => {
			imported.push(`${file.name} | ${file.type} | ${name}`);
			return { id: "steady", duration: 6 } as MediaAsset;
		}) as unknown as typeof editor.media.importFile;
		const sent: unknown[] = [];
		const fetchImpl = (async (url: string, init?: RequestInit) => {
			if (url !== "/api/agent/stabilize") return new Response(new Uint8Array(8));
			sent.push(JSON.parse(String(init?.body)));
			return Response.json({ stabilized: "stabilized/clip-1-strong-edges.mp4", duration: 6 });
		}) as unknown as typeof fetch;
		await stabilizeClip({ editor, clip: { trackId: tracks().main.id, elementId: "cam" }, strength: "strong", crop: false, fetchImpl });
		expect(sent).toEqual([{ strength: "strong", crop: false, projectId: "p", mediaId: "media-cam", start: 2, end: 8 }]);
		expect(imported).toEqual(["cam stabilized.mp4 | video/mp4 | cam · stabilized"]);
		expect(all()[0]).toMatchObject({ id: "cam", mediaId: "steady", startTime: t(5), duration: t(4), trimStart: t(1), trimEnd: t(1), sourceDuration: t(6), params: { opacity: 0.5 } });
		editor.command.undo();
		expect(all()[0]).toMatchObject({ mediaId: "media-cam", trimStart: t(3), trimEnd: t(13), sourceDuration: t(20) });
	});
});

describe("A file made from a clip in its place", () => {
	const replace = (editor: ReturnType<typeof EditorCore.getInstance>, source: { duration: number; from: number; reversed?: boolean }) =>
		editor.command.execute({ command: new ReplaceClipSourceCommand({ trackId: tracks().main.id, elementId: "cam", source: { mediaId: "new", duration: t(source.duration), from: t(source.from), reversed: source.reversed } }) });

	test("a speed ramp moves to the new file's moments", () => {
		const retime = { rate: 1, points: [{ time: t(61), rate: 1 }, { time: t(62), rate: 0.25 }] };
		const editor = setup({ ...video("cam", 0, 4), trimStart: t(60), trimEnd: t(20), sourceDuration: t(90), retime } as unknown as VideoElement, true);
		replace(editor, { duration: 12, from: 59 });
		expect(all()[0]).toMatchObject({ mediaId: "new", trimStart: t(1), retime: { rate: 1, points: [{ time: t(2), rate: 1 }, { time: t(3), rate: 0.25 }] } });
		editor.command.undo();
		expect(all()[0]).toMatchObject({ mediaId: "media-cam", trimStart: t(60), retime });
	});

	test("sound taken out of the clip plays from the new file, when that has sound, and still belongs to the clip", () => {
		const cam = { ...video("cam", 5, 4), trimStart: t(3), trimEnd: t(13), sourceDuration: t(20), isSourceAudioEnabled: false } as VideoElement;
		const sound = (more: object = {}) => ({ ...audio("sound", 5, 4), mediaId: "media-cam", trimStart: t(3), trimEnd: t(13), sourceDuration: t(20), ...more }) as UploadAudioElement;
		const after = ({ piece = sound(), hasAudio = true, reversed = false }: { piece?: UploadAudioElement; hasAudio?: boolean; reversed?: boolean }) => {
			const editor = setup(cam, true, piece);
			editor.media.setAssets({ assets: [{ id: "new", name: "New", type: "video", hasAudio } as MediaAsset] });
			replace(editor, { duration: 6, from: 2, reversed });
			return { editor, piece: all().find(({ id }) => id === "sound") as UploadAudioElement };
		};
		const { editor, piece } = after({});
		expect(piece).toMatchObject({ mediaId: "new", startTime: t(5), duration: t(4), trimStart: t(1), trimEnd: t(1), sourceDuration: t(6) });
		expect(isSeparatedAudioOf({ audio: piece, video: tracks().main.elements[0] as VideoElement })).toBe(true);
		editor.command.undo();
		expect(all().find(({ id }) => id === "sound")).toMatchObject({ mediaId: "media-cam", trimStart: t(3) });
		// A silent file, one that plays backwards, a locked piece and one longer than the file leave it as it is.
		for (const kept of [{ hasAudio: false }, { reversed: true }, { piece: sound({ locked: true }) }, { piece: sound({ duration: t(8), trimEnd: t(9) }) }]) {
			expect(after(kept).piece).toMatchObject({ mediaId: "media-cam", trimStart: t(3) });
		}
	});

	test("a crossfade out of the clip stays and goes on from the new file, also backwards", () => {
		for (const reversed of [false, true]) {
			const clip = { ...video("cam", 0, 4), trimStart: t(3), trimEnd: t(13), sourceDuration: t(20) } as VideoElement;
			const next = { ...video("next", 4, 4) } as VideoElement;
			const part = { ...clip, id: "part", startTime: t(4), duration: t(0.5), trimStart: t(7), trimEnd: t(12.5), transitionOf: "next", transitionFrom: "cam" } as VideoElement;
			const editor = setup(clip, true, undefined, [part]);
			editor.timeline.updateTracks({ ...tracks(), main: { ...tracks().main, elements: [clip, next] } });
			replace(editor, { duration: 6, from: 2, reversed });
			expect(all().find((element) => element.id === "part")).toMatchObject({ mediaId: "new", startTime: t(4), duration: t(0.5), trimStart: t(5), trimEnd: t(0.5), sourceDuration: t(6), transitionFrom: "cam" });
			editor.command.undo();
			expect(all().find((element) => element.id === "part")).toMatchObject({ mediaId: "media-cam", trimStart: t(7) });
		}
	});
});

describe("Remove a logo or text from the editor", () => {
	const area = { x: 1700.4, y: 40, width: 180, height: 60.2 };
	const server = (answer: Record<string, unknown>) => {
		const sent: unknown[] = [];
		const fetchImpl = (async (url: string, init?: RequestInit) => {
			if (url !== "/api/agent/remove-area") return new Response(new Uint8Array(8));
			sent.push(JSON.parse(String(init?.body)));
			return Response.json(answer);
		}) as unknown as typeof fetch;
		return { sent, fetchImpl };
	};

	test("sends the area with the clip's range, and the clip plays the cleaned file; one Undo takes it back", async () => {
		const clip = { ...video("cam", 5, 4), trimStart: t(3), trimEnd: t(13), sourceDuration: t(20), params: { opacity: 0.5 } } as unknown as VideoElement;
		const editor = setup(clip, true);
		const imported: string[] = [];
		editor.media.importFile = (async ({ file, name }: { file: File; name?: string }) => {
			imported.push(`${file.name} | ${file.type} | ${name}`);
			return { id: "clean", duration: 6 } as MediaAsset;
		}) as unknown as typeof editor.media.importFile;
		const { sent, fetchImpl } = server({ cleaned: "cleaned/clip-1.mp4", duration: 6 });
		await removeAreaFromClip({ editor, clip: { trackId: tracks().main.id, elementId: "cam" }, area, fill: "blur", fetchImpl });
		expect(sent).toEqual([{ ...area, fill: "blur", projectId: "p", mediaId: "media-cam", start: 2, end: 8 }]);
		expect(imported).toEqual(["cam cleaned.mp4 | video/mp4 | cam · cleaned"]);
		expect(all()[0]).toMatchObject({ id: "cam", mediaId: "clean", startTime: t(5), duration: t(4), trimStart: t(1), trimEnd: t(1), params: { opacity: 0.5 } });
		editor.command.undo();
		expect(all()[0]).toMatchObject({ mediaId: "media-cam", trimStart: t(3), trimEnd: t(13) });
	});

	test("the background of an area is read from the range the clip would be cleaned in, and nothing changes", async () => {
		const clip = { ...video("cam", 5, 4), trimStart: t(3), trimEnd: t(13), sourceDuration: t(20) } as unknown as VideoElement;
		const editor = setup(clip, true);
		const { sent, fetchImpl } = server({ cleaned: "cleaned/clip-1-background.png", steady: false });
		const shown = { width: 60 } as ImageBitmap;
		const original = globalThis.createImageBitmap;
		globalThis.createImageBitmap = (async () => shown) as unknown as typeof createImageBitmap;
		try {
			expect(await findBackground({ editor, clip: { trackId: tracks().main.id, elementId: "cam" }, area, signal: new AbortController().signal, fetchImpl })).toEqual({ picture: shown, steady: false });
		} finally {
			globalThis.createImageBitmap = original;
		}
		expect(sent).toEqual([{ ...area, fill: "background", preview: true, projectId: "p", mediaId: "media-cam", start: 2, end: 8 }]);
		expect(all()[0]).toMatchObject({ mediaId: "media-cam" });
		await expect(findBackground({ editor, clip: { trackId: "gone", elementId: "cam2" }, area, signal: new AbortController().signal, fetchImpl })).rejects.toThrow();
	});

	test("a picture goes whole, and its clip shows the cleaned PNG", async () => {
		const picture = { ...video("meme", 1, 3), type: "image", mediaId: "media-meme" } as unknown as TimelineElement;
		const editor = setup(audio("music", 0, 4), false, undefined, [picture]);
		editor.media.importFile = (async () => ({ id: "clean" }) as MediaAsset) as unknown as typeof editor.media.importFile;
		const { sent, fetchImpl } = server({ cleaned: "cleaned/clip-2.png" });
		await removeAreaFromClip({ editor, clip: { trackId: "t-meme", elementId: "meme" }, area, fill: "delogo", fetchImpl });
		expect(sent).toEqual([{ ...area, fill: "delogo", projectId: "p", mediaId: "media-meme" }]);
		expect(tracks().overlay[0].elements[0]).toMatchObject({ id: "meme", mediaId: "clean", startTime: t(1) });
	});
});

describe("Make 3D model from the editor", () => {
	test("sends the picture whole, and its clip shows the model in the same place and time; one Undo brings the picture back", async () => {
		const picture = { ...video("hero", 1, 3), type: "image", mediaId: "media-hero", params: { scale: 0.5 } } as unknown as TimelineElement;
		const editor = setup(audio("music", 0, 4), false, undefined, [picture]);
		const imported: string[] = [];
		editor.media.importFile = (async ({ file, name }: { file: File; name?: string }) => {
			imported.push(`${file.name} | ${file.type} | ${name}`);
			return { id: "hero-model" } as MediaAsset;
		}) as unknown as typeof editor.media.importFile;
		const sent: unknown[] = [];
		const fetchImpl = (async (url: string, init?: RequestInit) => {
			if (url !== "/api/agent/model3d") return new Response(new Uint8Array(8));
			sent.push(JSON.parse(String(init?.body)));
			return Response.json({ model: "models/clip-1.glb", bytes: 2048 });
		}) as unknown as typeof fetch;
		await makeModelFromPicture({ editor, clip: { trackId: "t-hero", elementId: "hero" }, fetchImpl });
		expect(sent).toEqual([{ projectId: "p", mediaId: "media-hero" }]);
		expect(imported).toEqual(["hero 3D.glb | model/gltf-binary | hero · 3D"]);
		expect(tracks().overlay[0].elements).toHaveLength(1);
		expect(tracks().overlay[0].elements[0]).toMatchObject({ id: "hero", type: "image", mediaId: "hero-model", startTime: t(1), duration: t(3), params: { scale: 0.5 } });
		editor.command.undo();
		expect((tracks().overlay[0].elements[0] as ImageElement).mediaId).toBe("media-hero");
	});
});

describe("Add a skeleton from the editor", () => {
	const model = { ...video("hero", 1, 3), type: "image", mediaId: "media-hero", params: { "model.rotationY": 30 } } as unknown as TimelineElement;
	const clip = { trackId: "t-hero", elementId: "hero" };

	test("sends the model whole, and its clip shows the model with bones, with its params; one Undo brings the earlier model back", async () => {
		const editor = setup(audio("music", 0, 4), false, undefined, [model]);
		const imported: string[] = [];
		editor.media.importFile = (async ({ file, name }: { file: File; name?: string }) => {
			imported.push(`${file.name} | ${file.type} | ${name}`);
			return { id: "hero-rigged" } as MediaAsset;
		}) as unknown as typeof editor.media.importFile;
		const sent: unknown[] = [];
		const fetchImpl = (async (url: string, init?: RequestInit) => {
			if (url !== "/api/agent/rig") return new Response(new Uint8Array(8));
			sent.push(JSON.parse(String(init?.body)));
			return Response.json({ model: "models/clip-2.glb", bones: 24, boneNames: ["hips"], bytes: 2048 });
		}) as unknown as typeof fetch;
		await addSkeletonToModel({ editor, clip, fetchImpl });
		expect(sent).toEqual([{ projectId: "p", mediaId: "media-hero" }]);
		expect(imported).toEqual(["hero with bones.glb | model/gltf-binary | hero · with bones"]);
		expect(tracks().overlay[0].elements[0]).toMatchObject({ id: "hero", mediaId: "hero-rigged", startTime: t(1), duration: t(3), params: { "model.rotationY": 30 } });
		editor.command.undo();
		expect((tracks().overlay[0].elements[0] as ImageElement).mediaId).toBe("media-hero");
	});

	test("a model that has a skeleton already leaves the clip as it is", async () => {
		const editor = setup(audio("music", 0, 4), false, undefined, [model]);
		const refuse = (async () => Response.json({ error: "The 3D model already has a skeleton" }, { status: 400 })) as unknown as typeof fetch;
		await addSkeletonToModel({ editor, clip, fetchImpl: refuse });
		expect((tracks().overlay[0].elements[0] as ImageElement).mediaId).toBe("media-hero");
		expect(localizeErrorDetail(MODEL_HAS_BONES, createTranslator("id"))).toBe("Model 3D ini sudah punya tulang. Atur posenya di tab 3D.");
	});
});
