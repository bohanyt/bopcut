import { afterAll, afterEach, beforeAll, expect, mock, spyOn, test } from "bun:test";
import { Window } from "happy-dom";
import { act } from "react";
import type { Root } from "react-dom/client";
import type { TProject } from "@/project/types";
import type { GraphicElement, TScene } from "@/timeline";
import { allElements, allTracks, fixture, refs, t } from "@/timeline/__tests__/compound-fixtures";

// Stub the GPU modules (unused here) before EditorCore pulls them in.
mock.module("@/services/renderer/compositor/wasm-compositor", () => ({ wasmCompositor: {} }));
mock.module("@/services/renderer/gpu-renderer", () => ({ gpuRenderer: {}, initializeGpuRenderer: async () => {}, isGpuAvailable: () => false }));
const { EditorCore } = await import("@/core");
const { AgentDraftCommand } = await import("@/agent/draft-command");
const { RenderTreeController } = await import("@/preview/components/render-tree-controller");
const { CanvasRenderer } = await import("@/services/renderer/canvas-renderer");
const { CompoundNode } = await import("@/services/renderer/nodes/compound-node");
const { GraphicNode } = await import("@/services/renderer/nodes/graphic-node");
const { resolveRenderTree } = await import("@/services/renderer/resolve");
const graphics = await import("@/services/renderer/renderer-device");

const dom = new Window();
const globals = { window: dom, document: dom.document, navigator: dom.navigator, HTMLElement: dom.HTMLElement, IS_REACT_ACT_ENVIRONMENT: true };
const originals = Object.keys(globals).map((key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)] as const);
let root: Root | null = null;
let limits: ReturnType<typeof spyOn> | null = null;
beforeAll(() => {
	for (const [key, value] of Object.entries(globals)) Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
	limits = spyOn(graphics, "getRendererLimits").mockReturnValue({ maxTextureDimension: 4096, maxSurfaceDimension: 4096 });
});
afterAll(async () => {
	limits?.mockRestore();
	await dom.close();
	for (const [key, descriptor] of originals) {
		if (descriptor) Object.defineProperty(globalThis, key, descriptor);
		else delete (globalThis as Record<string, unknown>)[key];
	}
});
afterEach(async () => {
	if (root) await act(async () => { root?.unmount(); });
	root = null;
	EditorCore.reset();
});

function open() {
	EditorCore.reset();
	const editor = EditorCore.getInstance();
	editor.save.stop();
	const scenes = fixture();
	editor.project.setActiveProject({
		project: {
			metadata: { id: "p", name: "p", createdAt: new Date(0), updatedAt: new Date(0) },
			scenes, currentSceneId: "main",
			settings: { fps: { numerator: 30, denominator: 1 }, canvasSize: { width: 1920, height: 1080 }, background: { type: "color", color: "#000000" } },
		} as unknown as TProject,
	});
	editor.scenes.setScenes({ scenes, activeSceneId: "main" });
	return editor;
}

/** The scenes with the nested scene's box at another time; nothing else changes. */
function retimeBox(scenes: TScene[], sceneId: string, start: number, duration: number): TScene[] {
	return scenes.map((scene) => {
		if (scene.id !== sceneId) return scene;
		const retime = (element: GraphicElement) => ({ ...element, startTime: t(start), duration: t(duration) });
		return {
			...scene,
			tracks: {
				...scene.tracks,
				overlay: scene.tracks.overlay.map((track) => track.type === "graphic"
					? { ...track, elements: track.elements.map((element) => retime(element as GraphicElement)) }
					: track) as TScene["tracks"]["overlay"],
			},
		};
	});
}

test("a timing edit inside a compound reaches the next preview frame; the outer clip keeps its timing; Undo and Redo too", async () => {
	const editor = open();
	// Title (2–5 s), box (1–5 s) and music grouped: the compound starts at 1 s; the box starts at 0 inside it.
	const { sceneId } = editor.timeline.createCompound({ elements: refs });
	const nestedBox = () => allElements(allTracks(editor.scenes.getScenes().find((scene) => scene.id === sceneId)!.tracks))
		.find((element) => element.type === "graphic")!;
	expect([nestedBox().startTime, nestedBox().duration]).toEqual([t(0), t(4)]);

	const { createRoot } = await import("react-dom/client");
	const host = dom.document.createElement("div");
	dom.document.body.appendChild(host);
	root = createRoot(host as never);
	await act(async () => { root?.render(<RenderTreeController />); });

	// The preview draws a frame whenever the render tree is replaced (the frame scheduler listens here).
	const playhead = t(1.5);
	const renderer = new CanvasRenderer({ width: 1920, height: 1080, fps: { numerator: 30, denominator: 1 } });
	const frames: Promise<{ boxShown: boolean; outer: [number, number] }>[] = [];
	const nextFrame = async () => {
		const tree = editor.renderer.getRenderTree()!;
		await resolveRenderTree({ node: tree, renderer, time: playhead });
		const compound = tree.children.find((node) => node instanceof CompoundNode) as InstanceType<typeof CompoundNode>;
		const box = compound.params.content.children.find((node) => node instanceof GraphicNode)!;
		return { boxShown: compound.resolved !== null && box.resolved !== null, outer: [compound.params.timeOffset, compound.params.duration] as [number, number] };
	};
	const unsubscribe = editor.renderer.subscribe(() => { frames.push(nextFrame()); });
	const drawnAfter = async (change: () => void) => {
		const before = frames.length;
		await act(async () => change());
		expect(frames.length).toBe(before + 1);
		return frames[before];
	};

	try {
		expect(await nextFrame()).toEqual({ boxShown: true, outer: [t(1), t(4)] });

		// Only the box's timing inside the compound changes (an agent draft or another tab can do this
		// while the main timeline is open): it starts at 1 s inside, so at 1.5 s (0.5 s inside) it is gone.
		const before = editor.scenes.getScenes();
		const after = retimeBox(before, sceneId, 1, 3);
		await drawnAfter(() => editor.command.execute({ command: new AgentDraftCommand({ before, after, selection: [], openBefore: "main" }) }))
			.then((frame) => expect(frame).toEqual({ boxShown: false, outer: [t(1), t(4)] }));
		expect(editor.scenes.getActiveScene().id).toBe("main");

		await drawnAfter(() => editor.command.undo()).then((frame) => expect(frame).toEqual({ boxShown: true, outer: [t(1), t(4)] }));
		await drawnAfter(() => editor.command.redo()).then((frame) => expect(frame).toEqual({ boxShown: false, outer: [t(1), t(4)] }));
	} finally {
		unsubscribe();
	}
});
