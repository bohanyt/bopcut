import { afterAll, afterEach, beforeAll, expect, mock, test } from "bun:test";
import { Window } from "happy-dom";
import { act } from "react";
import type { Root } from "react-dom/client";
import { audio, fixture, getHost } from "@/timeline/__tests__/compound-fixtures";

mock.module("@/services/renderer/compositor/wasm-compositor", () => ({ wasmCompositor: {} }));
mock.module("@/services/renderer/gpu-renderer", () => ({ gpuRenderer: {}, initializeGpuRenderer: async () => {}, isGpuAvailable: () => false }));
const { EditorCore } = await import("@/core");
const { LocaleProvider } = await import("@/i18n/provider");
const { trackAudioFx } = await import("@/media/track-sound");
const { usePropertiesStore } = await import("../stores/properties-store");
const { PropertiesPanel } = await import("../index");
const { openTrackSound, TrackSoundLink } = await import("./track-sound-panel");

const dom = new Window();
const globals = {
	window: dom, document: dom.document, navigator: dom.navigator, Node: dom.Node, Element: dom.Element, HTMLElement: dom.HTMLElement,
	HTMLInputElement: dom.HTMLInputElement, HTMLTextAreaElement: dom.HTMLTextAreaElement,
	requestAnimationFrame: () => 0, cancelAnimationFrame: () => {}, IS_REACT_ACT_ENVIRONMENT: true,
};
const originals = Object.keys(globals).map((key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)] as const);
let root: Root | null = null;
beforeAll(() => {
	for (const [key, value] of Object.entries(globals)) Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
});
afterAll(async () => {
	await dom.close();
	for (const [key, descriptor] of originals) {
		if (descriptor) Object.defineProperty(globalThis, key, descriptor);
		else delete (globalThis as Record<string, unknown>)[key];
	}
});
afterEach(async () => {
	if (root) await act(async () => { root?.unmount(); });
	root = null;
	dom.document.body.innerHTML = "";
	usePropertiesStore.setState({ activeTabPerType: {}, request: null, soundTrackId: null });
	EditorCore.reset();
});

const voice = { trackId: "voices", elementId: "voice" };
async function open({ link = false, ...track }: { audioFx?: Record<string, number | string | boolean>; locked?: boolean; link?: boolean } = {}) {
	EditorCore.reset();
	const editor = EditorCore.getInstance();
	editor.save.stop();
	const scenes = fixture();
	getHost(scenes).tracks.audio = [{ id: "voices", name: "Voices", type: "audio", muted: false, elements: [audio("voice", 0, 6, 0)], ...track }];
	editor.project.setActiveProject({
		project: {
			metadata: { id: "p", name: "p", createdAt: new Date(0), updatedAt: new Date(0) },
			scenes, currentSceneId: "main",
			settings: { fps: { numerator: 30, denominator: 1 }, canvasSize: { width: 1920, height: 1080 } },
		} as never,
	});
	editor.scenes.setScenes({ scenes, activeSceneId: "main" });
	editor.selection.setSelectedElements({ elements: [voice] });
	const { createRoot } = await import("react-dom/client");
	root = createRoot(dom.document.body.appendChild(dom.document.createElement("div")) as never);
	await act(async () => { root?.render(<LocaleProvider initialLocale="en">{link ? <TrackSoundLink trackId="voices" /> : <PropertiesPanel />}</LocaleProvider>); });
	return editor;
}
const q = (selector: string) => dom.document.querySelector(selector) as unknown as HTMLElement | null;
const cards = () => [...dom.document.querySelectorAll("[data-audio-effect]")].map((node) => node.getAttribute("data-audio-effect"));
const fxOf = (editor: ReturnType<typeof EditorCore.getInstance>) => trackAudioFx(editor.timeline.getTrackById({ trackId: "voices" })!);

test("a track's effects take the place of the clip's settings, and a clip selected takes it back for good", async () => {
	const editor = await open({ audioFx: { eqMid2Db: 4, compOn: true } });
	await act(async () => { openTrackSound(editor, "voices"); });
	expect(editor.selection.getSelectedElements()).toEqual([]);
	expect(q("[data-track-sound]")?.textContent).toContain("Voices: track effects");
	expect(cards()).toEqual(["eq", "comp"]);
	// The track's panel has no way to itself.
	expect(q("[data-track-sound-link]")).toBeNull();

	await act(async () => { editor.selection.setSelectedElements({ elements: [voice] }); });
	expect(q("[data-track-sound]")).toBeNull();
	await act(async () => { editor.selection.clearSelection(); });
	expect(q("[data-track-sound]")).toBeNull();
});

test("an effect switched off there is saved on the track, in one Undo step, and the clip keeps its own", async () => {
	const editor = await open({ audioFx: { compOn: true } });
	await act(async () => { openTrackSound(editor, "voices"); });
	await act(async () => { q('[data-audio-effect="comp"] [role="switch"]')!.click(); });
	expect(fxOf(editor).compOn).toBe(false);
	const [clip] = editor.timeline.getElementsWithTracks({ elements: [voice] });
	expect((clip?.element as { params: Record<string, unknown> }).params.compOn).toBeUndefined();
	await act(async () => { editor.command.undo(); });
	expect(fxOf(editor).compOn).toBe(true);
});

test("the close button puts the empty panel back, and a track that is gone does too", async () => {
	const editor = await open();
	await act(async () => { openTrackSound(editor, "voices"); });
	expect(q("[data-track-sound] [data-audio-effects-empty]")?.textContent).toContain("all clips on this track");
	await act(async () => { q('[data-track-sound] [aria-label="Close track effects"]')!.click(); });
	expect(q("[data-track-sound]")).toBeNull();
	await act(async () => { openTrackSound(editor, "not-there"); });
	expect(q("[data-track-sound]")).toBeNull();
});

test("a locked track shows its effects but cannot be changed until it is unlocked", async () => {
	const editor = await open({ audioFx: { compOn: true }, locked: true });
	await act(async () => { openTrackSound(editor, "voices"); });
	expect(q("[data-track-sound] [inert]")).not.toBeNull();
	const unlock = [...dom.document.querySelectorAll('[data-track-sound] [role="note"] button')][0] as unknown as HTMLElement;
	await act(async () => { unlock.click(); });
	expect(editor.timeline.getTrackById({ trackId: "voices" })?.locked).toBeFalsy();
	expect(q("[data-track-sound] [inert]")).toBeNull();
});

test("a clip's Audio effects tab names its track's effects and opens them", async () => {
	const editor = await open({ audioFx: { eqMid2Db: 4, compOn: true }, link: true });
	expect(q("[data-track-sound-link]")?.textContent).toContain("Equalizer → Compressor");
	await act(async () => { q("[data-track-sound-link]")!.click(); });
	expect(usePropertiesStore.getState().soundTrackId).toBe("voices");
	expect(editor.selection.getSelectedElements()).toEqual([]);
});
