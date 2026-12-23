import { afterAll, afterEach, beforeAll, beforeEach, expect, mock, spyOn, test } from "bun:test";
import type { ReactNode } from "react";
import { Window } from "happy-dom";
import { act } from "react";
import type { Root } from "react-dom/client";
import { audio, fixture, getHost } from "@/timeline/__tests__/compound-fixtures";

mock.module("@/services/renderer/compositor/wasm-compositor", () => ({ wasmCompositor: {} }));
mock.module("@/services/renderer/gpu-renderer", () => ({
	gpuRenderer: {},
	initializeGpuRenderer: async () => {},
	isGpuAvailable: () => false,
}));
// Loaded before the globals below: some modules choose their code by the presence of a document.
const { EditorCore } = await import("@/core");
const { useEditor } = await import("@/editor/use-editor");
const { LocaleProvider } = await import("@/i18n/provider");
const { AudioEffectsTab, AudioEffectsSummary } = await import("./audio-effects-tab");
const { usePropertiesStore } = await import("../stores/properties-store");
const { readAudioChain } = await import("@/media/audio-chain");
const { readCompressor } = await import("@/media/audio-compressor");
const { readEq } = await import("@/media/audio-eq");
const { toast } = await import("sonner");
const menu = await import("@/components/ui/dropdown-menu");

const dom = new Window();
const globals = {
	window: dom,
	document: dom.document,
	navigator: dom.navigator,
	Node: dom.Node,
	Element: dom.Element,
	HTMLElement: dom.HTMLElement,
	HTMLInputElement: dom.HTMLInputElement,
	IS_REACT_ACT_ENVIRONMENT: true,
};
const originals = Object.keys(globals).map((key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)] as const);
let root: Root;
let frames: FrameRequestCallback[] = [];

function setup(params: Record<string, number | string | boolean> = {}) {
	EditorCore.reset();
	const editor = EditorCore.getInstance();
	editor.save.stop();
	const scenes = fixture();
	const voice = audio("voice", 0, 6, 0);
	voice.params = { ...voice.params, ...params };
	getHost(scenes).tracks.audio = [{ id: "audio", name: "Audio", type: "audio", muted: false, elements: [voice] }];
	editor.project.setActiveProject({
		project: {
			metadata: { id: "p", name: "p", createdAt: new Date(0), updatedAt: new Date(0) },
			scenes,
			currentSceneId: "main",
			settings: { fps: { numerator: 30, denominator: 1 }, canvasSize: { width: 1920, height: 1080 } },
		} as never,
	});
	editor.scenes.setScenes({ scenes, activeSceneId: "main" });
	return editor;
}

function Panel() {
	const editor = useEditor();
	useEditor((e) => e.scenes.getActiveSceneOrNull());
	const [selected] = editor.timeline.getElementsWithTracks({ elements: [{ trackId: "audio", elementId: "voice" }] });
	return selected ? <><AudioEffectsTab element={selected.element} trackId="audio" /><AudioEffectsSummary element={selected.element} /></> : null;
}

const stored = () => {
	const [selected] = EditorCore.getInstance().timeline.getElementsWithTracks({ elements: [{ trackId: "audio", elementId: "voice" }] });
	return (selected?.element as { params: Record<string, unknown> }).params;
};
const q = (selector: string) => dom.document.querySelector(selector) as unknown as HTMLElement | null;
const cards = () => [...dom.document.querySelectorAll("[data-audio-effect]")].map((node) => node.getAttribute("data-audio-effect"));

async function render(params?: Record<string, number | string | boolean>, before?: (editor: ReturnType<typeof setup>) => void) {
	const editor = setup(params);
	before?.(editor);
	const { createRoot } = await import("react-dom/client");
	root = createRoot(dom.document.body.appendChild(dom.document.createElement("div")) as never);
	await act(async () => { root.render(<LocaleProvider initialLocale="en"><Panel /></LocaleProvider>); });
	return editor;
}

beforeAll(() => {
	for (const [name, value] of Object.entries(globals)) Object.defineProperty(globalThis, name, { configurable: true, writable: true, value });
	const proto = dom.HTMLElement.prototype as unknown as { setPointerCapture: () => void; releasePointerCapture: () => void };
	proto.setPointerCapture = () => {};
	proto.releasePointerCapture = () => {};
});
afterAll(async () => {
	await dom.close();
	for (const [name, descriptor] of originals) {
		if (descriptor) Object.defineProperty(globalThis, name, descriptor);
		else delete (globalThis as Record<string, unknown>)[name];
	}
});
beforeEach(() => {
	frames = [];
	globalThis.requestAnimationFrame = ((callback: FrameRequestCallback) => frames.push(callback)) as never;
	globalThis.cancelAnimationFrame = () => {};
});
afterEach(async () => {
	await act(async () => { root.unmount(); });
	dom.document.body.innerHTML = "";
	delete (globalThis as Record<string, unknown>).IntersectionObserver;
	EditorCore.reset();
});


test("a clip without effects shows the empty chain and the way to add one", async () => {
	await render();
	expect(q("[data-audio-effects-empty]")).not.toBeNull();
	expect(q("[data-audio-effects-add]")?.textContent).toContain("Add effect");
	expect(q("[data-audio-effects-bypass]")).toBeNull();
	expect(q("[data-audio-effects-summary]")?.textContent).toContain("No effects");
});

test("a clip from before the chain shows its equalizer and compressor, in the order they run", async () => {
	await render({ eqMid2Db: 4, compOn: true });
	expect(cards()).toEqual(["eq", "comp"]);
	expect(q("[data-audio-effects-summary]")?.textContent).toContain("Equalizer → Compressor");
	expect(q("[data-audio-effects-unusual]")).toBeNull();
});

test("the chain's order is the stored one, and an unusual one gets a note that puts it back", async () => {
	const editor = await render({ eqMid2Db: 4, compOn: true, audioChain: "comp,eq" });
	expect(cards()).toEqual(["comp", "eq"]);
	const note = q("[data-audio-effects-unusual]");
	expect(note?.textContent).toContain("Equalizer usually goes before Compressor.");
	await act(async () => { (note?.querySelector("button") as unknown as HTMLElement).click(); });
	expect(stored().audioChain).toBe("eq,comp");
	expect(cards()).toEqual(["eq", "comp"]);
	expect(q("[data-audio-effects-unusual]")).toBeNull();
	// One Undo step.
	await act(async () => { editor.command.undo(); });
	expect(stored().audioChain).toBe("comp,eq");
});

test("dragging a grip onto another card moves the effect there", async () => {
	await render({ eqMid2Db: 4, compOn: true, audioEffect: "echo" });
	expect(cards()).toEqual(["eq", "comp", "fx"]);
	const grip = q('[data-audio-effect="fx"] [data-audio-effect-grip]')!;
	const target = q('[data-audio-effect="eq"]')!;
	const data = { effectAllowed: "", dropEffect: "", setData: () => {}, setDragImage: () => {} };
	const drag = (node: Element, type: string) => {
		const event = new dom.Event(type, { bubbles: true, cancelable: true }) as unknown as { dataTransfer: unknown };
		event.dataTransfer = data;
		node.dispatchEvent(event as never);
	};
	await act(async () => { drag(grip, "dragstart"); });
	await act(async () => { drag(target, "dragover"); });
	await act(async () => { drag(target, "drop"); });
	expect(stored().audioChain).toBe("fx,eq,comp");
	expect(cards()).toEqual(["fx", "eq", "comp"]);
});

test("a drag from elsewhere (a file) is not taken as a move", async () => {
	await render({ eqMid2Db: 4, compOn: true });
	const target = q('[data-audio-effect="eq"]')!;
	const event = new dom.Event("dragover", { bubbles: true, cancelable: true });
	await act(async () => { target.dispatchEvent(event as never); });
	expect(event.defaultPrevented).toBe(false);
});

test("hear without effects is a preview switch, cleared when the tab closes", async () => {
	const editor = await render({ compOn: true });
	const calls: [string, boolean][] = [];
	const original = editor.audio.setClipEffectsBypassed.bind(editor.audio);
	editor.audio.setClipEffectsBypassed = (id: string, on: boolean) => {
		calls.push([id, on]);
		original(id, on);
	};
	const button = q("[data-audio-effects-bypass]")!;
	await act(async () => { button.click(); });
	expect(button.getAttribute("aria-pressed")).toBe("true");
	expect(calls).toEqual([["voice", true]]);
	// Nothing about it is saved.
	expect(stored().audioChain).toBeUndefined();
	await act(async () => { root.unmount(); });
	expect(calls.at(-1)).toEqual(["voice", false]);
	root = { unmount: () => {} } as never;
});

test("the muffled/echo/radio card switches off without losing its kind, and is named by it", async () => {
	await render({ audioEffect: "radio", audioEffectAmount: 70 });
	expect(cards()).toEqual(["fx"]);
	const toggle = q("[aria-label='Radio on']")!;
	expect(toggle.getAttribute("aria-checked")).toBe("true");
	await act(async () => { toggle.click(); });
	expect(stored()).toMatchObject({ audioEffect: "radio", audioEffectAmount: 70, audioEffectOff: true });
	expect(cards()).toEqual(["fx"]);
});

test("the track's other clips take this clip's effects in place of their own, in one Undo step", async () => {
	const said = spyOn(toast, "success").mockImplementation(() => "" as never);
	const others = [audio("other", 6, 2, 0), audio("same", 8, 2, 0), audio("locked", 10, 2, 0)];
	const editor = await render({ audioChain: "comp,eq", compOn: true, compRatio: 6, eqMid2Db: 4 }, (made) => {
		const { tracks } = made.scenes.getActiveScene();
		others[0].params = { ...others[0].params, revOn: true, compOn: true, compAttack: 50 };
		others[1].params = { ...others[1].params, audioChain: "comp,eq", compOn: true, compRatio: 6, eqMid2Db: 4 };
		others[2].locked = true;
		tracks.audio[0].elements.push(...others);
	});
	const params = () => editor.scenes.getActiveScene().tracks.audio[0].elements.map((element) => (element as { params: Record<string, unknown> }).params);
	const [, before, , lockedBefore] = params();
	const button = q("[data-audio-effects-to-track]")!;
	// The locked one is not among them.
	expect(button.textContent).toBe("Use on the track's other clips (2)");
	await act(async () => { button.click(); });
	const [, other, , locked] = params();
	expect(readAudioChain(other)).toEqual(["comp", "eq"]);
	expect(readCompressor(other)).toEqual(readCompressor(stored()));
	expect(readEq(other)).toEqual(readEq(stored()));
	expect(other.revOn).toBe(false);
	expect(locked).toEqual(lockedBefore);
	expect(said.mock.calls.map(([text]) => text)).toEqual(["The track's other clips have these audio effects now (1)"]);
	editor.command.undo();
	expect(params()[1]).toEqual(before);
	said.mockRestore();
});

test("a clip alone on its track has no others to give its effects to", async () => {
	await render({ compOn: true });
	expect(q("[data-audio-effects-to-track]")).toBeNull();
});

test("the summary opens the Audio effects tab", async () => {
	await render({ compOn: true });
	const open = [...dom.document.querySelectorAll("[data-audio-effects-summary] button")][0] as unknown as HTMLElement;
	await act(async () => { open.click(); });
	expect(usePropertiesStore.getState().activeTabPerType.audio).toBe("audioEffects");
	expect(usePropertiesStore.getState().request).toMatchObject({ elementType: "audio", tabId: "audioEffects" });
});

test("removing the last effect while comparing hears the clip normally again", async () => {
	const editor = await render({ compOn: true });
	const calls: [string, boolean][] = [];
	const original = editor.audio.setClipEffectsBypassed.bind(editor.audio);
	editor.audio.setClipEffectsBypassed = (id: string, on: boolean) => {
		calls.push([id, on]);
		original(id, on);
	};
	await act(async () => { q("[data-audio-effects-bypass]")!.click(); });
	const { removeAudioFx } = await import("@/media/audio-chain");
	await act(async () => {
		editor.timeline.previewElements({ updates: [{ trackId: "audio", elementId: "voice", updates: { params: removeAudioFx(stored(), "comp") } as never }] });
		editor.timeline.commitPreview();
	});
	expect(cards()).toEqual([]);
	expect(calls.at(-1)).toEqual(["voice", false]);
});

type Rendered = { render: (props: { children?: ReactNode; onSelect?: (event: Event) => void; disabled?: boolean }) => ReactNode };
/** Radix menus open in a portal happy-dom never mounts: their items render in place, as buttons. */
function inlineMenus() {
	const spies = [
		spyOn(menu.DropdownMenuContent as unknown as Rendered, "render").mockImplementation(({ children }) => <div data-inline-menu="">{children}</div>),
		spyOn(menu.DropdownMenuItem as unknown as Rendered, "render").mockImplementation(({ children, onSelect, disabled }) => (
			<button type="button" disabled={disabled} onClick={() => onSelect?.(new Event("select"))}>{children}</button>
		)),
		spyOn(menu.DropdownMenuLabel as unknown as Rendered, "render").mockImplementation(({ children }) => <span>{children}</span>),
		spyOn(menu.DropdownMenuSeparator as unknown as Rendered, "render").mockImplementation(() => <hr />),
	];
	return () => { for (const spy of spies) spy.mockRestore(); };
}
const menuItem = (scope: string, label: string) =>
	[...dom.document.querySelectorAll(`${scope} [data-inline-menu] button`)].find((button) => button.textContent === label) as unknown as HTMLButtonElement | undefined;

test("added from the menu, an effect goes to its usual place and opens, even after it was folded and removed", async () => {
	const restore = inlineMenus();
	try {
		await render({ audioEffect: "echo" });
		expect(cards()).toEqual(["fx"]);
		// What is already there cannot be added twice; the kinds share one place.
		expect(menuItem("body", "Radio")?.disabled).toBe(true);
		await act(async () => { menuItem("body", "Equalizer")!.click(); });
		expect(stored().audioChain).toBe("eq,fx");
		expect(cards()).toEqual(["eq", "fx"]);
		const fold = () => q('[data-audio-effect="eq"] button[aria-expanded]')!;
		expect(fold().getAttribute("aria-expanded")).toBe("true");
		await act(async () => { fold().click(); });
		expect(fold().getAttribute("aria-expanded")).toBe("false");
		await act(async () => { menuItem('[data-audio-effect="eq"]', "Remove")!.click(); });
		expect(cards()).toEqual(["fx"]);
		await act(async () => { menuItem("body", "Equalizer")!.click(); });
		expect(fold().getAttribute("aria-expanded")).toBe("true");
		// The menu moves it without dragging.
		await act(async () => { menuItem('[data-audio-effect="eq"]', "Move down")!.click(); });
		expect(cards()).toEqual(["fx", "eq"]);
		expect(menuItem('[data-audio-effect="eq"]', "Move down")?.disabled).toBe(true);
	} finally {
		restore();
	}
});

test("the menu offers a gate and a de-esser to clean up and a limiter beside the compressor, each in its usual place", async () => {
	const restore = inlineMenus();
	try {
		await render({ compOn: true });
		const labels = [...dom.document.querySelectorAll("body > div > [data-audio-effects] > div:last-of-type [data-inline-menu] span")].map((label) => label.textContent);
		expect(labels).toEqual(["Clean up", "Tone", "Dynamics", "Space", "Character (one at a time)"]);
		await act(async () => { menuItem("body", "Limiter")!.click(); });
		await act(async () => { menuItem("body", "Noise gate")!.click(); });
		await act(async () => { menuItem("body", "De-esser")!.click(); });
		expect(stored().audioChain).toBe("gate,comp,deess,limit");
		expect(cards()).toEqual(["gate", "comp", "deess", "limit"]);
		expect(stored()).toMatchObject({ gateOn: true, deessOn: true, limitOn: true });
		expect(q("[data-audio-effects-summary]")?.textContent).toContain("Noise gate → Compressor → De-esser → Limiter");
		for (const fx of ["gate", "deess", "limit"]) expect(q(`[data-audio-effect="${fx}"] [data-dynamics-meter="${fx}"]`)).not.toBeNull();
		expect(menuItem("body", "Limiter")?.disabled).toBe(true);
		// Moved above the compressor, the limiter gets a note.
		await act(async () => { menuItem('[data-audio-effect="limit"]', "Move up")!.click(); });
		await act(async () => { menuItem('[data-audio-effect="limit"]', "Move up")!.click(); });
		expect(q("[data-audio-effects-unusual]")?.textContent).toContain("Compressor usually goes before Limiter.");
	} finally {
		restore();
	}
});
