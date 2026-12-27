import { afterAll, afterEach, beforeAll, expect, mock, spyOn, test } from "bun:test";
import { Canvas } from "@napi-rs/canvas";
import type { MediaAsset } from "@/media/types";
import { resetTextMeasurementContext } from "@/text/measure-element";
import type { ElementRef, TextElement, UploadAudioElement } from "@/timeline/types";
import { DEFAULTS } from "@/timeline/defaults";
import { fixture, getHost, t, text } from "@/timeline/__tests__/compound-fixtures";

mock.module("@/services/renderer/compositor/wasm-compositor", () => ({ wasmCompositor: {} }));
mock.module("@/services/renderer/gpu-renderer", () => ({ gpuRenderer: {}, initializeGpuRenderer: async () => {}, isGpuAvailable: () => false }));
const { EditorCore } = await import("@/core");
const { addTypingSound, useTypingSound } = await import("./typing-sound");
const { toast } = await import("sonner");

const previous = Object.getOwnPropertyDescriptor(globalThis, "OffscreenCanvas");
beforeAll(() => {
	Object.defineProperty(globalThis, "OffscreenCanvas", { configurable: true, writable: true, value: Canvas });
	resetTextMeasurementContext();
});
afterAll(() => {
	if (previous) Object.defineProperty(globalThis, "OffscreenCanvas", previous);
	else Reflect.deleteProperty(globalThis, "OffscreenCanvas");
	resetTextMeasurementContext();
});
afterEach(() => { EditorCore.reset(); mock.restore(); });

const clip: ElementRef = { trackId: "t-text", elementId: "hook" };

function setup(params: Record<string, unknown>) {
	EditorCore.reset();
	const editor = EditorCore.getInstance();
	editor.save.stop();
	const scenes = fixture();
	const host = getHost(scenes);
	const typed = { ...text("hook", 2, 6), name: "Hook", params: { ...DEFAULTS.text.element.params, content: "halo semua", ...params } } as TextElement;
	host.tracks.overlay = [{ id: "t-text", name: "Text", type: "text", hidden: false, elements: [typed] } as never];
	host.tracks.audio = [];
	editor.project.setActiveProject({ project: { metadata: { id: "p", name: "p", createdAt: new Date(0), updatedAt: new Date(0) }, scenes, currentSceneId: "main", settings: { fps: { numerator: 30, denominator: 1 }, canvasSize: { width: 1920, height: 1080 } } } as never });
	editor.scenes.setScenes({ scenes, activeSceneId: "main" });
	const files: File[] = [], words: unknown[] = [];
	editor.media.importFile = (async ({ file, words: given }: { file: File; words?: unknown }) => {
		files.push(file);
		words.push(given);
		return { id: `sound-${files.length}`, duration: 1 } as MediaAsset;
	}) as unknown as typeof editor.media.importFile;
	return { editor, files, words };
}
const sounds = () => EditorCore.getInstance().scenes.getActiveScene().tracks.audio.flatMap(({ elements }) => elements) as UploadAudioElement[];
const places = () => sounds().map(({ mediaId, name, startTime }) => ({ mediaId, name, startTime }));

test("a typed text gets one sound clip from its first letter, and Undo takes it away in one step", async () => {
	const { editor, files, words } = setup({ "animation.in": "typewriter", "animation.inDuration": 1 });
	await addTypingSound({ editor, clip });
	// Read for words, and none in it: so captions do not listen to it.
	expect(words).toEqual([[]]);
	// Ten letters in a second: the first at 0.1 s.
	expect(places()).toEqual([{ mediaId: "sound-1", name: "Hook · typing", startTime: t(2.1) }]);
	expect(files.map(({ name, type }) => `${name} | ${type}`)).toEqual(["Hook · typing.wav | audio/wav"]);
	expect(sounds()[0].duration).toBe(t(0.9 + 0.13));
	expect(files[0].size).toBe(44 + 1.03 * 48_000 * 2);
	expect(useTypingSound.getState().running).toBe(false);
	editor.command.undo();
	expect(sounds()).toEqual([]);
});

test("typed in and deleted out are two sounds; added again after a change they are replaced and keep their volume", async () => {
	const { editor } = setup({ "animation.in": "typewriter", "animation.inDuration": 1, "animation.out": "typewriter", "animation.outDuration": 1 });
	await addTypingSound({ editor, clip });
	expect(places().map(({ startTime }) => startTime)).toEqual([t(2.1), t(7)]);
	const { tracks } = editor.scenes.getActiveScene();
	const track = tracks.audio.find(({ elements }) => elements.some(({ startTime }) => startTime === t(7)))!;
	const last = track.elements.find(({ startTime }) => startTime === t(7))!;
	editor.timeline.updateElements({ updates: [{ trackId: track.id, elementId: last.id, patch: { params: { ...last.params, volume: -6 } } }] });
	const hook = tracks.overlay[0].elements[0] as TextElement;
	editor.timeline.updateElements({ updates: [{ ...clip, patch: { params: { ...hook.params, content: "halo dunia" } } }] });
	await addTypingSound({ editor, clip });
	expect(sounds().map(({ mediaId, startTime, params }) => [mediaId, startTime, params.volume]).sort()).toEqual([["sound-3", t(2.1), 0], ["sound-4", t(7), -6]]);
});

test("a text that is not typed says so and adds nothing", async () => {
	const said = spyOn(toast, "info").mockImplementation(() => "");
	const { editor, files } = setup({ typewriter: 0.5 });
	await addTypingSound({ editor, clip });
	expect([files.length, sounds().length, said.mock.calls.length]).toEqual([0, 0, 1]);
});

test("the sound is not laid on another timeline opened meanwhile", async () => {
	const { editor } = setup({ "animation.in": "typewriter" });
	const add = editor.media.importFile;
	const other = editor.scenes.getScenes().find(({ id }) => id !== "main")!;
	editor.media.importFile = (async (options: Parameters<typeof add>[0]) => {
		editor.scenes.setScenes({ scenes: editor.scenes.getScenes(), activeSceneId: other.id });
		return add(options);
	}) as typeof add;
	await addTypingSound({ editor, clip });
	expect(editor.scenes.getScenes().flatMap(({ tracks }) => tracks.audio.flatMap(({ elements }) => elements)).filter(({ name }) => name.includes("typing"))).toEqual([]);
});
