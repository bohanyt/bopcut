import { afterEach, describe, expect, mock, spyOn, test } from "bun:test";
import { toast } from "sonner";
import type { MediaAsset } from "@/media/types";
import type { TProject } from "@/project/types";
import type { ImageElement, SceneTracks, TimelineElement, TScene, VideoElement } from "@/timeline";
import { rect, scene, t, text, video } from "@/timeline/__tests__/compound-fixtures";
import type { SubjectBox } from "./layout";

mock.module("@/services/renderer/compositor/wasm-compositor", () => ({ wasmCompositor: {} }));
mock.module("@/services/renderer/gpu-renderer", () => ({
	gpuRenderer: {}, initializeGpuRenderer: async () => {}, isGpuAvailable: () => false,
}));
const { EditorCore } = await import("@/core");
const { resetClipTools } = await import("@/editing/clip-tool");
const { coverSource } = await import("./source");
const { makeCover } = await import("./make-cover");

const row = (elements: TimelineElement[], more: object = {}) => ({ id: `t-${elements[0]?.id ?? "empty"}`, name: "T", type: elements[0]?.type ?? "video", hidden: false, muted: false, elements, ...more });
const tracks = (main: TimelineElement[], ...overlay: ReturnType<typeof row>[]) => ({ main: { ...row(main), id: "t-main", type: "video" }, overlay, audio: [] }) as unknown as SceneTracks;
const image = (id: string, start: number, seconds: number) => ({ ...video(id, start, seconds), type: "image" }) as unknown as ImageElement;
const compound = (id: string, start: number, seconds: number, more: object = {}) => ({ ...video(id, start, seconds), type: "compound", sceneId: `in-${id}`, ...more }) as unknown as TimelineElement;
const asset = (id: string, type: "video" | "image", name = `${id}.${type === "video" ? "mp4" : "png"}`) => ({ id: `media-${id}`, type, name, width: 1920, height: 1080, file: new File(["x"], name) }) as unknown as MediaAsset;

describe("the picture a cover is made of", () => {
	const assets = [asset("cam", "video"), asset("top", "video"), asset("photo", "image"), asset("prop", "image", "prop.glb"), asset("in", "video"), asset("second", "video")];
	const source = (each: SceneTracks, at: number, more: object = {}) => {
		const found = coverSource({ scenes: [], tracks: each, at: t(at), assets, ...more });
		return found && [found.name, found.seconds];
	};

	test("the clip on Main, else the topmost one; a selected clip there goes first", () => {
		const both = tracks([{ ...video("cam", 0, 4), trimStart: t(10), retime: { rate: 2, maintainPitch: true } } as VideoElement], row([text("title", 0, 9)]), row([video("top", 0, 9)]), row([image("photo", 0, 9)]));
		expect(source(both, 1.5)).toEqual(["cam", 13]);
		expect(source(both, 5)).toEqual(["top", 5]);
		const selected = (elementId: string) => ({ selected: [{ trackId: `t-${elementId}`, elementId }] });
		expect(source(both, 1.5, selected("photo"))).toEqual(["photo", undefined]);
		expect(source(both, 1.5, selected("title"))).toEqual(["cam", 13]);
		// Select all names none of them, and a selected clip on a hidden track is not seen.
		expect(source(both, 1.5, { selected: [...selected("photo").selected, ...selected("top").selected] })).toEqual(["cam", 13]);
		const hidden = tracks([video("cam", 0, 4)], row([image("photo", 0, 9)], { hidden: true }));
		expect(source(hidden, 1.5, selected("photo"))).toEqual(["cam", 1.5]);
	});

	test("nothing in a gap, behind hidden clips, or of a 3D model, a graphic or text", () => {
		expect(source(tracks([video("cam", 0, 4)]), 4)).toBeNull();
		expect(source(tracks([{ ...video("cam", 0, 4), hidden: true }], row([image("photo", 0, 4)], { hidden: true })), 1)).toBeNull();
		expect(source(tracks([image("prop", 0, 4)], row([text("title", 0, 4)]), row([rect("bar", 0, 4)])), 1)).toBeNull();
	});

	test("inside a compound clip at its own time, and of the angle a multicam clip shows", () => {
		const inside = scene("in-box", tracks([video("in", 0, 20)]), { kind: "compound" } as never);
		expect(source(tracks([{ ...compound("box", 2, 5), trimStart: t(8) } as TimelineElement]), 3, { scenes: [inside] })).toEqual(["in", 9]);
		const angles = scene("in-cams", tracks([], row([video("cam", 0, 20)], { id: "a1" }), row([video("second", 0, 20)], { id: "a2" })), { kind: "compound", multicam: { angles: ["a1", "a2"] } } as never);
		expect(source(tracks([compound("cams", 0, 5, { angle: "a2" })]), 1, { scenes: [angles] })).toEqual(["second", 1]);
	});
});

describe("Make a cover", () => {
	afterEach(() => { resetClipTools(); EditorCore.reset(); });

	function setup({ cutout = false, canvas = { width: 1080, height: 1920 }, at = 2, main = [video("cam", 0, 10)] as TimelineElement[] } = {}) {
		EditorCore.reset();
		const editor = EditorCore.getInstance();
		editor.save.stop();
		const scenes: TScene[] = [scene("main", tracks(main))];
		editor.project.setActiveProject({
			project: {
				metadata: { id: "p", name: "p", createdAt: new Date(0), updatedAt: new Date(0) },
				scenes, currentSceneId: "main", settings: { fps: { numerator: 30, denominator: 1 }, canvasSize: canvas },
			} as unknown as TProject,
		});
		editor.scenes.setScenes({ scenes, activeSceneId: "main" });
		const assets = [asset("cam", "video"), asset("photo", "image")];
		editor.media.getAssets = () => assets;
		editor.media.startImport = (() => ({ projectId: "p", signal: new AbortController().signal })) as never;
		editor.media.importFile = (async ({ file }: { file: File }) => {
			const still = { id: `media-${file.name}`, type: "image", name: file.name, width: 1920, height: 1080, file } as unknown as MediaAsset;
			assets.push(still);
			return still;
		}) as never;
		editor.playback.getCurrentTime = () => t(at);
		const said: string[] = [];
		const spies = (["success", "info", "warning", "error", "loading"] as const).map((kind) => spyOn(toast, kind).mockImplementation(((title: string, options?: { description?: string }) => {
			said.push([kind, title, options?.description].filter(Boolean).join(" | "));
			return kind;
		}) as never));
		let release = () => {};
		const held = new Promise<void>((resolve) => { release = resolve; });
		const fetchImpl = (async (url: string, init?: RequestInit) => {
			if (!init?.method) return url.startsWith("/api/agent/file") ? new Response(new Uint8Array(8)) : Response.json({ available: cutout });
			await held;
			return Response.json({ cutout: "cutouts/still.png" });
		}) as unknown as typeof fetch;
		const frames: number[] = [];
		const make = (box: SubjectBox | null = { left: 0.3, top: 0.2, right: 0.7, bottom: 1 }, wide = false) => makeCover(editor, {
			wide, fetchImpl, readBox: async () => ({ size: { width: 1920, height: 1080 }, box }),
			readFrame: async ({ time }) => { frames.push(time); return new Blob(["png"], { type: "image/png" }); },
		});
		const settle = async () => { release(); await new Promise((resolve) => setTimeout(resolve, 20)); };
		const cover = () => editor.scenes.getScenes().find(({ id }) => id !== "main");
		return { editor, said, frames, make, settle, cover, restore: () => spies.forEach((spy) => spy.mockRestore()) };
	}

	test("a scene in the video's frame with the clean frame and two lines, open and with the first line selected; one Undo takes it back", async () => {
		const { editor, said, frames, make, cover, restore } = setup();
		try {
			await make();
			expect(frames).toEqual([2]);
			const made = cover()!;
			expect(made).toMatchObject({ name: "Cover", canvasSize: { width: 1080, height: 1920 }, isMain: false });
			expect(made.tracks.overlay.map(({ elements: [line] }) => line.params.content)).toEqual(["YOUR TITLE", "GOES HERE"]);
			expect(made.tracks.main.elements[0]).toMatchObject({ type: "image", mediaId: "media-cam cover 2.00s.png", duration: t(5), params: { "transform.scaleX": 3.1605 } });
			expect(editor.scenes.getActiveScene().id).toBe(made.id);
			expect(editor.selection.getSelectedElements()).toEqual([{ trackId: made.tracks.overlay[0].id, elementId: made.tracks.overlay[0].elements[0].id }]);
			expect(said).toEqual([expect.stringMatching(/^success \| Now editing “Cover” \| Change the two lines.*cutout tool is not installed/)]);
			editor.command.undo();
			expect(editor.scenes.getScenes().map(({ id }) => id)).toEqual(["main"]);
			expect(editor.scenes.getActiveScene().id).toBe("main");
		} finally { restore(); }
	});

	test("the cut-out subject goes between the text and the picture, also when the video is open again by then", async () => {
		const { editor, said, make, settle, cover, restore } = setup({ cutout: true });
		try {
			await make();
			await editor.scenes.switchToScene({ sceneId: "main" });
			const plain = cover()!;
			await settle();
			expect(editor.scenes.getActiveScene().id).toBe("main");
			const { overlay, main } = cover()!.tracks;
			expect(overlay.map(({ name, type }) => [name, type]).at(-1)).toEqual(["Subject", "video"]);
			const subject = overlay.at(-1)!.elements[0] as ImageElement;
			expect(subject).toMatchObject({ mediaId: "media-cam cover 2.00s cutout.png", effects: [{ type: "outline", params: { color: "#ffffff" } }] });
			expect((main.elements[0] as ImageElement).effects?.map(({ type }) => type)).toEqual(["blur", "color-adjust"]);
			expect(Number(main.elements[0].params["transform.scaleX"])).toBeCloseTo(3.1605 * 1.08, 3);
			expect(Number(main.elements[0].params["transform.positionX"])).not.toBe(0);
			expect(said.at(-1)).toStartWith("success | The subject is cut out");
			// Undo shows the scene it changes, not the one that was open when the subject came.
			editor.command.undo();
			expect(editor.scenes.getActiveScene().id).toBe(plain.id);
			expect(cover()!.tracks).toEqual(plain.tracks);
			editor.command.redo();
			expect(cover()!.tracks.overlay.at(-1)!.elements[0].id).toBe(subject.id);
		} finally { restore(); }
	});

	test("the subject waits for the end of a drag", async () => {
		const { editor, make, settle, cover, restore } = setup({ cutout: true });
		try {
			await make();
			const { main } = cover()!.tracks;
			editor.timeline.previewElements({ updates: [{ trackId: main.id, elementId: main.elements[0].id, updates: { name: "dragged" } }] });
			await settle();
			expect(cover()!.tracks.overlay).toHaveLength(2);
			expect(editor.timeline.isPreviewActive()).toBe(true);
			editor.timeline.commitPreview();
			await settle();
			expect(cover()!.tracks.overlay).toHaveLength(3);
			expect(cover()!.tracks.main.elements[0].name).toBe("dragged");
		} finally { restore(); }
	});

	test("without a clear subject, or with the picture deleted meanwhile, the cover stays as it is", async () => {
		const none = setup({ cutout: true });
		try {
			await none.make(null);
			await none.settle();
			expect(none.cover()!.tracks.overlay).toHaveLength(2);
			expect(none.said.at(-1)).toStartWith("info | No clear subject");
		} finally { none.restore(); }
		const gone = setup({ cutout: true });
		try {
			await gone.make();
			const { main } = gone.cover()!.tracks;
			gone.editor.timeline.deleteElements({ elements: [{ trackId: main.id, elementId: main.elements[0].id }] });
			await gone.settle();
			expect(gone.cover()!.tracks.overlay).toHaveLength(2);
			expect(gone.said.at(-1)).toStartWith("warning | The cover changed");
		} finally { gone.restore(); }
	});

	test("a picture clip is used as it is, in 16:9 when asked; a second cover has its own name; nothing at the playhead says so", async () => {
		const { frames, make, editor, restore } = setup({ main: [image("photo", 0, 10)] });
		try {
			await make(null, true);
			await make(null, false);
			const [, first, second] = editor.scenes.getScenes();
			expect(frames).toEqual([]);
			expect(first).toMatchObject({ name: "Cover", canvasSize: { width: 1920, height: 1080 } });
			expect(first.tracks.main.elements[0]).toMatchObject({ mediaId: "media-photo" });
			// Made from the cover that was open, in its frame.
			expect(second).toMatchObject({ name: "Cover 2", canvasSize: { width: 1920, height: 1080 } });
		} finally { restore(); }
		const empty = setup({ at: 12 });
		try {
			await empty.make();
			expect(empty.said).toEqual([expect.stringMatching(/^info \| No video or picture is at the playhead/)]);
			expect(empty.cover()).toBeUndefined();
		} finally { empty.restore(); }
	});
});
