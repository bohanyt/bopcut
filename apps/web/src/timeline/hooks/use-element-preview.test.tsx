import { afterEach, beforeEach, expect, test } from "bun:test";
import { Window } from "happy-dom";
import { act } from "react";
import type { Root } from "react-dom/client";
import type { EditorCore as Editor } from "@/core";
import type { TextElement } from "@/timeline";
import { fixture, getHost, scene, t, text } from "@/timeline/__tests__/compound-fixtures";

let dom: Window;
let root: Root;
let editor: Editor;
let restore: () => void;

beforeEach(async () => {
	dom = new Window();
	const globals = {
		window: dom, document: dom.document, navigator: dom.navigator, Node: dom.Node, Element: dom.Element, HTMLElement: dom.HTMLElement,
		MutationObserver: dom.MutationObserver, getComputedStyle: dom.getComputedStyle.bind(dom), IS_REACT_ACT_ENVIRONMENT: true,
		requestAnimationFrame: dom.requestAnimationFrame.bind(dom), cancelAnimationFrame: dom.cancelAnimationFrame.bind(dom),
	};
	const originals = Object.entries(globals).map(([key, value]) => {
		const descriptor = Object.getOwnPropertyDescriptor(globalThis, key);
		Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
		return [key, descriptor] as const;
	});
	restore = () => {
		for (const [key, descriptor] of originals) {
			if (descriptor) Object.defineProperty(globalThis, key, descriptor);
			else Reflect.deleteProperty(globalThis, key);
		}
	};
	const { createRoot } = await import("react-dom/client");
	const { EditorCore } = await import("@/core");
	root = createRoot(document.body.appendChild(document.createElement("div")));
	EditorCore.reset();
	editor = EditorCore.createRenderOnly();
	editor.audio.dispose();
	const scenes = fixture();
	const host = getHost(scenes);
	host.tracks.overlay = [{ id: "titles", type: "text", name: "Titles", hidden: false, elements: [text("a", 0, 2), text("b", 2, 2)] }];
	scenes.push(scene("next", { ...host.tracks, overlay: [], audio: [], main: { ...host.tracks.main, elements: [] } }));
	const date = new Date(0);
	editor.project.setActiveProject({ project: {
		metadata: { id: "p", name: "Project", duration: t(4), createdAt: date, updatedAt: date },
		settings: { fps: { numerator: 30, denominator: 1 }, canvasSize: { width: 1000, height: 1000 }, background: { type: "color", color: "#000000" } },
		currentSceneId: "main", scenes, version: 1,
	} });
	editor.scenes.setScenes({ scenes, activeSceneId: "main" });
});

afterEach(async () => {
	await act(async () => root.unmount());
	const { EditorCore } = await import("@/core");
	EditorCore.reset();
	restore();
});

test("useElementPreview renders again for its own clip's previews and edits, not for other clips' (#1476)", async () => {
	const { useElementPreview } = await import("./use-element-preview");
	const element = getHost(editor.scenes.getScenes()).tracks.overlay[0].elements[0] as TextElement;
	const seen: number[] = [];
	function Panel() {
		const { renderElement } = useElementPreview({ trackId: "titles", elementId: "a", fallback: element });
		seen.push(Number((renderElement as TextElement).params.opacity ?? 1));
		return null;
	}
	await act(async () => root.render(<Panel />));
	const renders = () => seen.length;
	const first = renders();

	// Another clip dragged or scrubbed, then committed, then a plain edit of it: no new render.
	await act(async () => editor.timeline.previewElements({ updates: [{ trackId: "titles", elementId: "b", updates: { startTime: t(3) } }] }));
	await act(async () => editor.timeline.commitPreview());
	await act(async () => editor.timeline.updateElements({ updates: [{ trackId: "titles", elementId: "b", patch: { name: "B" } }] }));
	expect(renders()).toBe(first);

	// Its own preview shows at once; a cancel goes back to the stored clip.
	await act(async () => editor.timeline.previewElements({ updates: [{ trackId: "titles", elementId: "a", updates: { params: { opacity: 0.5 } } }] }));
	expect(seen.at(-1)).toBe(0.5);
	await act(async () => editor.timeline.discardPreview());
	expect(seen.at(-1)).toBe(1);
	// A committed preview stays, read from the scene rather than the fallback.
	await act(async () => editor.timeline.previewElements({ updates: [{ trackId: "titles", elementId: "a", updates: { params: { opacity: 0.75 } } }] }));
	await act(async () => editor.timeline.commitPreview());
	expect(seen.at(-1)).toBe(0.75);
	await act(async () => editor.timeline.updateElements({ updates: [{ trackId: "titles", elementId: "a", patch: { params: { ...element.params, opacity: 0.25 } } }] }));
	expect(seen.at(-1)).toBe(0.25);

	// In a scene without the clip it falls back to the given element, and back in its scene it reads the clip again.
	await act(async () => editor.scenes.switchToScene({ sceneId: "next" }));
	expect(seen.at(-1)).toBe(1);
	await act(async () => editor.scenes.switchToScene({ sceneId: "main" }));
	expect(seen.at(-1)).toBe(0.25);
});

test("a field that says what it shows sits out its clip's previews of anything else, and takes every edit (#1476)", async () => {
	const { useElementPreview } = await import("./use-element-preview");
	const element = getHost(editor.scenes.getScenes()).tracks.overlay[0].elements[0] as TextElement;
	const seen: TextElement[] = [];
	function Panel({ elementId }: { elementId: string }) {
		const { renderElement } = useElementPreview({ trackId: "titles", elementId, fallback: element, shows: ({ params }) => [params.opacity] });
		seen.push(renderElement);
		return null;
	}
	await act(async () => root.render(<Panel elementId="a" />));
	const first = seen.length;
	const preview = (params: Record<string, number>) => act(async () => editor.timeline.previewElements({ updates: [{ trackId: "titles", elementId: "a", updates: { params: { ...element.params, ...params } } }] }));
	// Dragged on the canvas: nothing it shows changes. Where the drag ends, it has the clip as it is now.
	for (const x of [10, 20, 30]) await preview({ "transform.positionX": x });
	expect(seen.length).toBe(first);
	await act(async () => editor.timeline.commitPreview());
	expect(seen.at(-1)!.params["transform.positionX"]).toBe(30);
	await preview({ "transform.positionX": 30, opacity: 0.5 });
	expect(seen.at(-1)!.params.opacity).toBe(0.5);
	await act(async () => editor.timeline.discardPreview());
	expect(seen.at(-1)!.params.opacity).toBe(element.params.opacity);
	// Another clip chosen while a preview runs is shown, though its values are the same.
	await preview({ "transform.positionX": 40 });
	await act(async () => root.render(<Panel elementId="b" />));
	expect(seen.at(-1)!.id).toBe("b");
});

test("the toolbar's curve button follows previews only while a keyframe is chosen (#1476)", async () => {
	const { useGraphEditorController } = await import("@/timeline/components/graph-editor/use-controller");
	const { LocaleProvider } = await import("@/i18n/provider");
	const ease = (id: string, time: number, value: number) => ({ id, time: t(time), value, segmentToNext: "linear" as const, tangentMode: "flat" as const });
	await act(async () => editor.timeline.updateElements({ updates: [{ trackId: "titles", elementId: "a", patch: { animations: { opacity: { keys: [ease("k1", 0, 0), ease("k2", 1, 1)] } } } }] }));
	const canOpen: boolean[] = [];
	function Button() {
		canOpen.push(useGraphEditorController().canOpen);
		return null;
	}
	await act(async () => root.render(<LocaleProvider initialLocale="en"><Button /></LocaleProvider>));
	const drag = (startTime: number) => act(async () => editor.timeline.previewElements({ updates: [{ trackId: "titles", elementId: "a", updates: { startTime: t(startTime) } }] }));
	const still = canOpen.length;
	await drag(0.1);
	await drag(0.2);
	expect(canOpen.length).toBe(still);
	await act(async () => editor.selection.setSelectedKeyframes({ keyframes: [{ trackId: "titles", elementId: "a", propertyPath: "opacity", keyframeId: "k1" }] }));
	expect(canOpen.at(-1)).toBe(true);
	const chosen = canOpen.length;
	await drag(0.3);
	expect(canOpen.length).toBeGreaterThan(chosen);
});
