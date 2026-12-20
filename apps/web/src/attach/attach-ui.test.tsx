import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, mock, spyOn, test } from "bun:test";
import { Window } from "happy-dom";
import { act, type ReactNode } from "react";
import type { Root } from "react-dom/client";
import { toast } from "sonner";
import type { ElementRef, GraphicElement, TimelineElement } from "@/timeline";
import { audio, fixture, rect, scene, t } from "@/timeline/__tests__/compound-fixtures";
import { CONTROLLER_ID } from "./controller";

mock.module("@/services/renderer/compositor/wasm-compositor", () => ({ wasmCompositor: {} }));
mock.module("@/services/renderer/gpu-renderer", () => ({ gpuRenderer: {}, initializeGpuRenderer: async () => {}, isGpuAvailable: () => false }));
type Said = { kind: string; text: string; description?: string };
const said: Said[] = [];
const spies = (["success", "info"] as const).map((kind) => spyOn(toast, kind).mockImplementation(((text: string, options?: { description?: string }) => {
	said.push({ kind, text, ...(options?.description && { description: options.description }) });
	return 0;
}) as never));
const { EditorCore } = await import("@/core");
const { LocaleProvider } = await import("@/i18n/provider");
const { PreviewViewportProvider } = await import("@/preview/components/preview-viewport");
const { withFollow } = await import("@/timeline/property-follow");
const { attachClips, attachToNewController, detachClips } = await import("./actions");
const { pickClip, startAttachPick, startClipPick, stopClipPick, useClipPick } = await import("./pick");
const { useEditor } = await import("@/editor/use-editor");
const { ownPoseAt } = await import("./follow");
const { startPointPick, stopPointPick, usePointPick } = await import("./point-pick");
const { PointPickLayer } = await import("./components/point-layer");
const { ClipPickLayer } = await import("./components/pick-layer");
const { AttachChoices } = await import("./components/attach-menu");
const { AttachedNote, AttachedSection } = await import("./components/attached-section");

const dom = new Window();
const globals = { window: dom, document: dom.document, navigator: dom.navigator, Node: dom.Node, Element: dom.Element, HTMLElement: dom.HTMLElement, KeyboardEvent: dom.KeyboardEvent, IS_REACT_ACT_ENVIRONMENT: true };
const originals = Object.keys(globals).map((key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)] as const);
let root: Root | null = null;
beforeAll(() => { for (const [key, value] of Object.entries(globals)) Object.defineProperty(globalThis, key, { configurable: true, writable: true, value }); });
afterAll(async () => {
	for (const spy of spies) spy.mockRestore();
	await dom.close();
	for (const [key, descriptor] of originals) {
		if (descriptor) Object.defineProperty(globalThis, key, descriptor);
		else Reflect.deleteProperty(globalThis, key);
	}
});
beforeEach(() => { said.length = 0; });
afterEach(async () => {
	await act(async () => { root?.unmount(); stopClipPick(); });
	root = null;
	dom.document.body.innerHTML = "";
	EditorCore.reset();
});

const canvasSize = { width: 1920, height: 1080 };
const A = { trackId: "t-a", elementId: "a" }, B = { trackId: "t-b", elementId: "b" }, CTRL = { trackId: "t-c", elementId: "ctrl" }, SONG = { trackId: "t-s", elementId: "song" };
const small = (id: string, x: number) => ({ ...rect(id, 0, 4), params: { "transform.positionX": x, "transform.scaleX": 0.1, "transform.scaleY": 0.1 } });

/** Two small boxes beside each other, a controller that is on top of them, and a sound. */
function setup(change: (tracks: ReturnType<typeof fixture>[0]["tracks"]) => void = () => undefined) {
	const track = (letter: string, element: GraphicElement) => ({ id: `t-${letter}`, name: letter, type: "graphic" as const, hidden: false, elements: [element] });
	const tracks = {
		...fixture()[0].tracks,
		overlay: [track("c", { ...small("ctrl", 0), name: "Mover", definitionId: CONTROLLER_ID }), track("a", small("a", -400)), track("b", small("b", 400))],
		audio: [{ id: "t-s", name: "Sound", type: "audio" as const, muted: false, elements: [audio("song", 0, 4)] }],
	};
	change(tracks);
	const scenes = [scene("main", tracks)];
	const editor = EditorCore.getInstance();
	editor.save.stop();
	editor.project.setActiveProject({ project: {
		metadata: { id: "p", name: "p", createdAt: new Date(0), updatedAt: new Date(0) }, scenes, currentSceneId: "main",
		settings: { fps: { numerator: 30, denominator: 1 }, canvasSize, background: { type: "color", color: "#000" } },
	} as never });
	editor.scenes.setScenes({ scenes, activeSceneId: "main" });
	editor.selection.setSelectedElements({ elements: [A] });
	return editor;
}
type Editor = ReturnType<typeof setup>;
const clip = (editor: Editor, ref: ElementRef): TimelineElement => editor.timeline.getElementsWithTracks({ elements: [ref] })[0].element;
const followed = (editor: Editor, ref: ElementRef) => clip(editor, ref).attachedTo?.to;
const show = async (node: ReactNode) => {
	const { createRoot } = await import("react-dom/client");
	root = createRoot(dom.document.body.appendChild(dom.document.createElement("div")) as never);
	await act(async () => { root?.render(<LocaleProvider initialLocale="en">{node}</LocaleProvider>); });
};
const query = (selector: string) => dom.document.querySelector(selector) as unknown as HTMLElement | null;
const press = async (target: HTMLElement, type = "click", at: { clientX?: number; clientY?: number } = {}) => {
	await act(async () => { target.dispatchEvent(new dom.MouseEvent(type, { bubbles: true, cancelable: true, ...at }) as never); });
};

describe("what attaching says", () => {
	test("one clip, several, those left out, and why nothing was attached", () => {
		const editor = setup();
		expect(attachClips(editor, { elements: [A], to: "ctrl" })).toBe(true);
		expect(attachClips(editor, { elements: [A, B, SONG], to: "ctrl" })).toBe(true);
		expect(attachClips(editor, { elements: [B, CTRL], to: "a" })).toBe(true);
		expect(attachClips(editor, { elements: [CTRL], to: "a" })).toBe(false);
		expect(attachClips(editor, { elements: [A], to: "song" })).toBe(false);
		expect(said).toEqual([
			{ kind: "success", text: "Attached to Mover" },
			{ kind: "success", text: "2 clips attached to Mover" },
			{ kind: "success", text: "Attached to a", description: "Left out: 1. a already follows them." },
			{ kind: "info", text: "a already follows the selected clip. Detach it first." },
			{ kind: "info", text: "Sound and effect clips have no place in the picture. Pick another clip." },
		]);
	});

	test("a locked clip stays as it is and is said so, the others are attached", () => {
		const editor = setup();
		editor.timeline.setElementsLocked({ elements: [A], locked: true });
		expect(attachClips(editor, { elements: [A, B], to: "ctrl" })).toBe(true);
		expect([followed(editor, A), followed(editor, B)]).toEqual([undefined, ["ctrl"]]);
		expect(said.map(({ text }) => text)).toEqual([expect.stringContaining("Locked clips stay"), "Attached to Mover"]);
	});

	test("a clip shrunk to nothing then is not attached to", () => {
		const editor = setup();
		editor.timeline.updateElements({ updates: [{ ...CTRL, patch: { params: { "transform.scaleX": 0.01, "transform.scaleY": 0.01 } } }] });
		expect(attachClips(editor, { elements: [A], to: "ctrl" })).toBe(false);
		expect(said[0].text).toStartWith("Mover is shrunk to nothing here.");
	});

	test("a new controller and a detach are seen, not said", () => {
		const editor = setup();
		attachToNewController(editor, [A, B]);
		const [made] = editor.selection.getSelectedElements();
		expect(clip(editor, made).name).toBe("Controller");
		expect([followed(editor, A), followed(editor, B)]).toEqual([[made.elementId], [made.elementId]]);
		detachClips(editor, [A, CTRL]);
		expect([followed(editor, A), followed(editor, B)]).toEqual([undefined, [made.elementId]]);
		expect(said).toEqual([]);
	});
});

describe("picking the clip to attach to", () => {
	test("goes on after a click that cannot be it, and ends with the one that can", () => {
		const editor = setup();
		startAttachPick(editor, [A, SONG]);
		expect(useClipPick.getState().waiting?.elements).toEqual([A]);
		pickClip("a");
		expect(said).toEqual([]);
		pickClip("song");
		expect(useClipPick.getState().waiting).not.toBeNull();
		pickClip("b");
		expect(useClipPick.getState().waiting).toBeNull();
		expect(followed(editor, A)).toEqual(["b"]);
	});

	test("of several clips, the others are attached to the clicked one", () => {
		const editor = setup();
		startAttachPick(editor, [A, B]);
		pickClip("a");
		expect([followed(editor, A), followed(editor, B)]).toEqual([undefined, ["a"]]);
	});

	/** The layer over a preview as large as the canvas, and a timeline with the clips `a` and `b`. */
	const showLayer = async () => {
		const pressed: string[] = [];
		const viewport = {
			screenToCanvas: ({ clientX, clientY }: { clientX: number; clientY: number }) => ({ x: clientX, y: clientY }),
			screenPixelsToLogicalThreshold: ({ screenPixels }: { screenPixels: number }) => ({ x: screenPixels, y: screenPixels }),
		};
		await show(
			<PreviewViewportProvider value={viewport as never}>
				<ClipPickLayer />
				{["a", "b"].map((id) => <div key={id} data-timeline-element-id={id}><button type="button" data-clip={id} onMouseDown={() => pressed.push(`down ${id}`)} onClick={() => pressed.push(`click ${id}`)} /></div>)}
			</PreviewViewportProvider>,
		);
		return pressed;
	};

	test("a click in the preview takes the topmost clip there, a controller by its mark, and looks through the only clip to attach", async () => {
		const editor = setup();
		await showLayer();
		expect(query("[data-attach-pick]")).toBeNull();
		await act(async () => startAttachPick(editor, [A]));
		const layer = query("[data-attach-pick]")!;
		expect(layer.querySelector('[role="status"]')?.textContent).toBe("Click the clip to attach to, here or on the timeline.");
		// Beside the controller's mark and the boxes there is only the video behind them.
		const under = async (clientX: number) => { await press(layer, "pointermove", { clientX, clientY: 540 }); return useClipPick.getState().pointed; };
		const background = await under(700);
		expect(background).toBe(editor.scenes.getActiveScene().tracks.main.elements[0].id);
		expect([await under(560), await under(950), await under(1360)]).toEqual([background, "ctrl", "b"]);
		await press(layer, "click", { clientX: 1360, clientY: 540 });
		expect(followed(editor, A)).toEqual(["b"]);
		expect(query("[data-attach-pick]")).toBeNull();
	});

	test("while a point is picked, the size and the turn can be asked for too; a clip on a point shows what it goes along with", async () => {
		const editor = setup();
		const viewport = { screenToCanvas: () => null, canvasToOverlay: () => ({ x: 0, y: 0 }), getDisplayScale: () => ({ x: 1, y: 1 }), pointerCapture: { cancelCaptureOn: () => undefined } };
		function Both() {
			const element = useEditor((e) => clip(e, A));
			return <PreviewViewportProvider value={viewport as never}><PointPickLayer /><AttachedSection element={element} trackId={A.trackId} /></PreviewViewportProvider>;
		}
		await show(<Both />);
		const asked = () => ["size", "turn"].map((what) => query(`[data-point-with="${what}"]`)?.getAttribute("aria-pressed"));
		await act(async () => startPointPick(editor, A));
		expect(asked()).toEqual(["false", "false"]);
		await press(query('[data-point-with="size"]')!);
		expect(asked()).toEqual(["true", "false"]);
		// It is still waiting, and asks for the same the next time.
		await act(async () => stopPointPick());
		await act(async () => startPointPick(editor, A));
		expect(asked()).toEqual(["true", "false"]);

		const film = editor.scenes.getActiveScene().tracks.main.elements[0].id;
		const attachedTo = { to: [film], rest: ownPoseAt(clip(editor, A), 0), offset: { x: 0, y: 0 }, turn: 5 };
		await act(async () => { stopPointPick(); editor.timeline.updateElements({ updates: [{ ...A, patch: { attachedTo } }] }); });
		expect(query("[data-follows-point] p")?.textContent).toMatch(/^Follows a point in .+, and its turn$/);
		await act(async () => startPointPick(editor, A));
		expect(asked()).toEqual(["false", "true"]);
		// Put back on its point it goes on as it did.
		await press(query("[data-point-again]")!);
		expect([usePointPick.getState().waiting?.again, ...asked()]).toEqual([true, undefined, undefined]);
		await act(async () => { stopPointPick(); usePointPick.setState({ size: false, turn: false }); });
	});

	test("nothing covers the picture when a panel beside it says the same", async () => {
		const editor = setup();
		await showLayer();
		await act(async () => startClipPick(editor, { elements: [A], hint: "follow.pickHintPhone", can: () => true, take: () => true, isSaidInPanel: true }));
		expect(query("[data-attach-pick]")?.getAttribute("aria-label")).toBe("Tap the clip to follow, or choose it from the list.");
		expect(query("[data-attach-pick]")?.textContent).toBe("");
	});

	test("a click on the timeline picks without selecting or dragging; afterwards the timeline is as before", async () => {
		const editor = setup();
		const pressed = await showLayer();
		await act(async () => startAttachPick(editor, [A]));
		await press(query('[data-clip="b"]')!, "mousedown");
		await press(query('[data-clip="b"]')!);
		expect(pressed).toEqual([]);
		expect(followed(editor, A)).toEqual(["b"]);
		expect(editor.selection.getSelectedElements()).toEqual([A]);
		await press(query('[data-clip="b"]')!);
		expect(pressed).toEqual(["click b"]);
	});

	test("ends with Escape, with Cancel, without a preview, and when the clips are gone", async () => {
		const editor = setup();
		await showLayer();
		const start = () => act(async () => startAttachPick(editor, [A]));
		const isOpen = () => query("[data-attach-pick]") !== null;
		await start();
		await act(async () => { dom.document.body.dispatchEvent(new dom.KeyboardEvent("keydown", { key: "Escape", bubbles: true }) as never); });
		expect(isOpen()).toBe(false);
		await start();
		await press(query("[data-attach-pick] button")!);
		expect(isOpen()).toBe(false);
		await start();
		await act(async () => root?.unmount());
		expect(useClipPick.getState().waiting).toBeNull();
		await showLayer();
		expect(isOpen()).toBe(false);
		await start();
		expect(isOpen()).toBe(true);
		await act(async () => editor.timeline.deleteElements({ elements: [A] }));
		expect(isOpen()).toBe(false);
	});
});

describe("the choices in a menu", () => {
	// Plain buttons in place of the menu parts, which only mount in an open menu.
	const Item = ({ children, onSelect, icon: _icon, inset: _inset, ...rest }: { children?: ReactNode; onSelect?: () => void; icon?: ReactNode; inset?: boolean }) => <button type="button" {...rest} onClick={onSelect}>{children}</button>;
	let choose: (value: string) => void = () => undefined;
	const kit = {
		Item, Separator: () => <hr />, Label: ({ children }: { children?: ReactNode }) => <p>{children}</p>,
		RadioGroup: ({ children, value, onValueChange }: { children?: ReactNode; value: string; onValueChange: (value: string) => void }) => { choose = onValueChange; return <div data-value={value}>{children}</div>; },
		RadioItem: ({ children, value, ...rest }: { children?: ReactNode; value: string }) => <button type="button" {...rest} data-value={value}>{children}</button>,
	} as never;

	test("name each clip with its start, tick the one it goes with, and attach to the chosen one", async () => {
		const editor = setup();
		await show(<AttachChoices clips={[A]} kit={kit} />);
		expect([...dom.document.querySelectorAll("[data-attach-to]")].slice(0, 2).map((item) => item.textContent)).toEqual(["Mover0:00", "b0:00"]);
		await act(async () => choose("b"));
		expect(followed(editor, A)).toEqual(["b"]);
		await act(async () => root?.unmount());
		await show(<AttachChoices clips={[A]} kit={kit} />);
		expect(query("div[data-value]")?.getAttribute("data-value")).toBe("b");
		const steps = said.length;
		await act(async () => choose("b"));
		expect(said).toHaveLength(steps);
		await press(query("[data-attach-pick-item]")!);
		expect(useClipPick.getState().waiting?.elements).toEqual([A]);
		await press(query("[data-attach-new]")!);
		expect(followed(editor, A)).toEqual([editor.selection.getSelectedElements()[0].elementId]);
	});

	test("say so when nothing else shows then", async () => {
		setup((tracks) => {
			tracks.overlay.splice(0, tracks.overlay.length, tracks.overlay[1]);
			tracks.main.elements = [];
		});
		await show(<AttachChoices clips={[A]} kit={kit} />);
		expect(dom.document.body.textContent).toContain("No other clip shows here");
	});
});

describe("Transform", () => {
	const section = (editor: Editor, ref: ElementRef) => <><AttachedNote element={clip(editor, ref)} /><AttachedSection element={clip(editor, ref)} trackId={ref.trackId} /></>;

	test("says what moves an attached clip besides its own numbers, and selects that", async () => {
		const editor = setup();
		attachClips(editor, { elements: [A], to: "ctrl" });
		await show(section(editor, A));
		expect(query("[data-attached-note]")?.textContent).toBe("Mover also moves this clip. The numbers below are the clip's own.");
		expect(query("[data-attached-to]")?.getAttribute("data-attached-to")).toBe("ctrl");
		await press(query("[data-select-followed]")!);
		expect(editor.selection.getSelectedElements()).toEqual([CTRL]);
	});

	test("says Nothing for a clip on its own, and has no such part for a sound", async () => {
		const editor = setup();
		await show(<>{section(editor, A)}<div id="song">{section(editor, SONG)}</div></>);
		expect(query("[data-attached-note]")).toBeNull();
		expect(query("[data-attached-to]")?.textContent).toBe("Nothing");
		expect(query("#song")?.textContent).toBe("");
	});

	test("says how many follow a setting of the clip, and selects them", async () => {
		const editor = setup();
		await show(section(editor, A));
		expect(query("[data-followers]")).toBeNull();
		await act(async () => {
			const { tracks } = editor.scenes.getActiveScene();
			const element = tracks.overlay.flatMap((track) => track.elements as TimelineElement[]).find(({ id }) => id === B.elementId)!;
			const animations = withFollow({ tracks, element, path: "opacity", follow: { to: [A.elementId], path: "opacity", amount: 1, offset: 0, delay: 0 } });
			editor.timeline.updateElements({ updates: [{ ...B, patch: { animations } }] });
		});
		expect(query("[data-followers]")?.textContent).toContain("Follow this: 1");
		await press(query("[data-followers] button")!);
		expect(editor.selection.getSelectedElements()).toEqual([B]);
	});

	test("of a controller, selects what is attached to it, or says how to attach something", async () => {
		const editor = setup();
		await show(section(editor, CTRL));
		expect(dom.document.body.textContent).toContain("Nothing is attached yet. In another clip's menu, choose Attach to…");
		await act(async () => { attachClips(editor, { elements: [A, B], to: "ctrl" }); });
		expect(dom.document.body.textContent).not.toContain("Nothing is attached yet.");
		await press(query("[data-select-followers]")!);
		expect(editor.selection.getSelectedElements()).toEqual([A, B]);
	});
});
