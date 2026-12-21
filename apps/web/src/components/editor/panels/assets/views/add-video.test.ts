import { afterEach, beforeEach, expect, mock, test } from "bun:test";
import { fixture, getHost, t, video } from "@/timeline/__tests__/compound-fixtures";
import type { RippleScope } from "@/ripple/scope";
import type { EditorCore as Editor } from "@/core";

mock.module("@/services/renderer/compositor/wasm-compositor", () => ({ wasmCompositor: {} }));
mock.module("@/services/renderer/gpu-renderer", () => ({
	gpuRenderer: {}, initializeGpuRenderer: async () => {}, isGpuAvailable: () => false,
}));
const { EditorCore } = await import("@/core");
const { addMediaToTimeline } = await import("./assets");

// A video added with + or a double click, while Main closes its gaps, goes right after the clips on
// Main: on a phone, + on one video after another put each on a new track over the first.

const fps = { numerator: 30, denominator: 1 };
let editor: Editor;

beforeEach(() => {
	EditorCore.reset();
	editor = EditorCore.createRenderOnly();
	editor.audio.dispose();
	const scenes = fixture();
	const host = getHost(scenes);
	host.tracks.overlay = [];
	host.tracks.audio = [];
	host.tracks.main.elements = [video("A", 0, 8)];
	const date = new Date(0);
	editor.project.setActiveProject({ project: {
		metadata: { id: "p", name: "Project", duration: t(8), createdAt: date, updatedAt: date },
		settings: { fps, canvasSize: { width: 1080, height: 1920 }, background: { type: "color", color: "#000000" }, ripplesMain: true },
		currentSceneId: "main", scenes, version: 1,
	} });
	editor.scenes.setScenes({ scenes, activeSceneId: "main" });
});

afterEach(() => EditorCore.reset());

const tracks = () => editor.scenes.getActiveScene().tracks;
const at = (clips: { name: string; startTime: number }[]) => clips.map((clip) => `${clip.name}@${clip.startTime / t(1)}`);
const add = (name: string, type: "video" | "image" | "audio", seconds: number, scope: RippleScope = "main") => {
	editor.command.rippleScope = scope;
	addMediaToTimeline({ editor, asset: { id: `m-${name}`, name, type, duration: seconds } as never, startTime: editor.playback.getCurrentTime() });
};

test("videos added one after another go after the clips on Main, in that order, one Undo step each", () => {
	add("b.mp4", "video", 4);
	add("c.mp4", "video", 2);
	expect(at(tracks().main.elements)).toEqual(["A@0", "b.mp4@8", "c.mp4@12"]);
	expect(tracks().overlay).toHaveLength(0);
	editor.command.undo();
	expect(at(tracks().main.elements)).toEqual(["A@0", "b.mp4@8"]);
});

test("a song, a picture, or a video where Main keeps its gaps, goes by the playhead as before", () => {
	add("song.mp3", "audio", 30);
	add("photo.jpg", "image", 5);
	add("b.mp4", "video", 4, "off");
	expect(at(tracks().main.elements)).toEqual(["A@0"]);
	expect(at(tracks().audio.flatMap(({ elements }) => elements))).toEqual(["song.mp3@0"]);
	expect(at(tracks().overlay.flatMap(({ elements }): { name: string; startTime: number }[] => elements)).sort()).toEqual(["b.mp4@0", "photo.jpg@0"]);
});
