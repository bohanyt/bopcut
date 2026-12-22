import { afterAll, afterEach, beforeAll, expect, mock, spyOn, test } from "bun:test";
import { Window } from "happy-dom";
import { act } from "react";
import type { Root } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { toast } from "sonner";
import type { TimelineTrack } from "@/timeline";

mock.module("@/services/renderer/compositor/wasm-compositor", () => ({ wasmCompositor: {} }));
mock.module("@/services/renderer/gpu-renderer", () => ({
	gpuRenderer: {}, initializeGpuRenderer: async () => {}, isGpuAvailable: () => false,
}));
// Loaded before the globals below: some modules choose their code by the presence of a document.
const { EditorCore } = await import("@/core");
const { LocaleProvider } = await import("@/i18n/provider");
const { createTranslator } = await import("@/i18n/translate");
const { buildNewProject } = await import("@/project/create");
const { scene, t: ticks, video, text } = await import("@/timeline/__tests__/compound-fixtures");
const { clipTransitionOf, transitionSpansByTrack } = await import("@/timeline/transition-link");
const { CutTransitionButtons, cutsWithoutTransition, cutAt, RequestedTransitionPicker, showPicked, TransitionPicker } = await import("./transition-picker");
const { TransitionSpans } = await import("./transition-spans");
const { addLastTransition, TransitionsView, transitionTarget } = await import("./transitions-view");
const { canHaveTransition, resetTransitionChoice, useTransitionPickerRequest } = await import("./transition-menu");
// The op the picker loads on first use, loaded now so a pick applies within one tick.
await import("@/agent/clip-transition");

const dom = new Window();
const globals = {
	window: dom,
	document: dom.document,
	navigator: dom.navigator,
	Node: dom.Node,
	HTMLElement: dom.HTMLElement,
	getComputedStyle: dom.getComputedStyle.bind(dom),
	requestAnimationFrame: dom.requestAnimationFrame.bind(dom),
	cancelAnimationFrame: dom.cancelAnimationFrame.bind(dom),
	ResizeObserver: class { observe() {} unobserve() {} disconnect() {} },
	IS_REACT_ACT_ENVIRONMENT: true,
};
const originals = Object.keys(globals).map((key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)] as const);
let root: Root | null = null;
const restore: Array<() => void> = [];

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
	for (const undo of restore.splice(0)) undo();
	dom.document.body.innerHTML = "";
	EditorCore.reset();
	resetTransitionChoice();
	useTransitionPickerRequest.setState({ clip: null });
});

const FRAME = ticks(1 / 30);
/** A compound clip with `left` seconds past its end: it cannot hold its last picture, as a video does. */
const compound = (id: string, start: number, duration: number, left = 0) =>
	({ ...video(id, start, duration), type: "compound", sceneId: "inner", trimEnd: ticks(left), sourceDuration: ticks(duration + left) }) as unknown as ReturnType<typeof video>;
const lane = (elements: unknown[], extra: Partial<TimelineTrack> = {}) =>
	({ id: "track-main", name: "Main", type: "video", muted: false, hidden: false, elements, ...extra }) as TimelineTrack;

test("a cut is two clips that touch (within half a frame) where the second has no transition and can take one", () => {
	const cuts = (track: TimelineTrack, withTransition: string[] = [], window?: { from: number; to: number }) =>
		cutsWithoutTransition({ track, withTransition: new Set(withTransition), frameTicks: FRAME, ...window }).map(({ before, after }) => `${before.id}|${after.id}`);
	const a = video("a", 0, 2);
	const b = { ...video("b", 2, 2), startTime: ticks(2) + Math.floor(FRAME / 3) };
	const c = video("c", 5, 1);
	expect(cuts(lane([c, b, a]))).toEqual(["a|b"]);
	// A gap is no cut; a clip with a transition already shows it instead.
	expect(cuts(lane([a, video("far", 2.2, 1)]))).toEqual([]);
	expect(cuts(lane([a, b]), ["b"])).toEqual([]);
	// No transitions on audio, on a locked track, into a locked or hidden clip.
	expect(cuts(lane([a, b], { type: "audio" } as never))).toEqual([]);
	expect(cuts(lane([a, b], { locked: true } as never))).toEqual([]);
	expect(cuts(lane([a, b], { hidden: true }))).toEqual([]);
	// The op refuses a clip on a hidden track: its menu and block offer none either.
	expect(canHaveTransition({ element: video("b", 2, 2), track: lane([a, b], { hidden: true }), sceneIsCompound: false })).toBe(false);
	expect(canHaveTransition({ element: video("b", 2, 2), track: lane([a, b]), sceneIsCompound: false })).toBe(true);
	expect(cuts(lane([a, { ...b, locked: true }]))).toEqual([]);
	expect(cuts(lane([a, { ...b, hidden: true }]))).toEqual([]);
	// Only the cuts in view.
	expect(cuts(lane([a, b, video("d", 4, 1)]), [], { from: ticks(3), to: ticks(10) })).toEqual(["b|d"]);
});

async function openTimeline(clips = [video("a", 0, 2), video("b", 2, 2)], fps = { numerator: 30, denominator: 1 }) {
	const editor = EditorCore.getInstance();
	editor.save.stop();
	const markDirty = spyOn(editor.save, "markDirty").mockImplementation(() => {});
	restore.push(() => markDirty.mockRestore());
	const project = buildNewProject({ name: "Cuts" });
	editor.project.setActiveProject({ project: { ...project, settings: { ...project.settings, fps, canvasSize: { width: 1080, height: 1920 } } } });
	const tracks = { overlay: [], audio: [], main: lane(clips) };
	editor.scenes.setScenes({ scenes: [{ ...scene("main", tracks as never), isMain: true }], activeSceneId: "main" });
	const { createRoot } = await import("react-dom/client");
	root = createRoot(dom.document.body.appendChild(dom.document.createElement("div")) as never);
	// The Premiere Pro style does not play a picked transition: nothing here plays.
	await act(async () => { root?.render(<LocaleProvider initialLocale="en" initialStyle="premiere"><TransitionPicker clipId="b" trackId="track-main" /></LocaleProvider>); });
	return editor;
}
const press = (selector: string) => act(async () => {
	(dom.document.querySelector(selector) as unknown as HTMLButtonElement).click();
	// The op loads on first use.
	await new Promise((resolve) => setTimeout(resolve, 0));
});
const spansOf = (editor: ReturnType<typeof EditorCore.getInstance>) => transitionSpansByTrack(editor.scenes.getActiveScene().tracks).get("track-main") ?? [];
const spanOf = (editor: ReturnType<typeof EditorCore.getInstance>) => spansOf(editor)[0];
/** A key pressed on the element `selector` (the slider's thumb takes arrows, a step each), and let go when `release`. */
const key = (selector: string, name: string, release = true) => act(async () => {
	const target = dom.document.querySelector(selector);
	target?.dispatchEvent(new dom.KeyboardEvent("keydown", { key: name, bubbles: true, cancelable: true }) as never);
	if (release) target?.dispatchEvent(new dom.KeyboardEvent("keyup", { key: name, bubbles: true, cancelable: true }) as never);
	await new Promise((resolve) => setTimeout(resolve, 0));
});
const pressed = () => [...dom.document.querySelectorAll("[aria-pressed='true']")].map((button) => button.textContent);

test("the picker sets, lengthens and removes the transition into the clip, each one Undo step", async () => {
	const editor = await openTimeline();
	expect(pressed()).toEqual(["None", "Even"]);
	// No transition yet: Apply to every cut has nothing to apply.
	expect(dom.document.querySelector("[data-transition-apply-all]")).toBeNull();
	await press("[data-transition-kind='flash']");
	expect(spanOf(editor)?.type).toBe("flash");
	expect(pressed()).toEqual(["White flash", "Even"]);
	const thumb = "[role='slider'][aria-label='Length']";
	expect(dom.document.querySelector(thumb)?.getAttribute("aria-valuetext")).toBe("0.5 s");

	// An arrow held down repeats: the length follows, applied once when the key is let go.
	await key(thumb, "ArrowRight", false);
	await key(thumb, "ArrowRight", false);
	expect(dom.document.querySelector(thumb)?.getAttribute("aria-valuetext")).toBe("0.7 s");
	expect(spanOf(editor)?.duration).toBe(ticks(0.5));
	await act(async () => {
		dom.document.querySelector(thumb)?.dispatchEvent(new dom.KeyboardEvent("keyup", { key: "ArrowRight", bubbles: true }) as never);
		await new Promise((resolve) => setTimeout(resolve, 0));
	});
	expect(spanOf(editor)?.duration).toBe(ticks(0.7));

	await press("[data-transition-kind='none']");
	expect(spanOf(editor)).toBeUndefined();
	await act(async () => { editor.command.undo(); });
	expect(spanOf(editor)?.duration).toBe(ticks(0.7));
	await act(async () => { editor.command.undo(); });
	expect(spanOf(editor)?.duration).toBe(ticks(0.5));
});

test("a transition dropped on a clip goes to the nearer of its two cuts, and nowhere without one", () => {
	const track = lane([video("a", 0, 2), video("b", 2, 2), video("c", 4, 2), video("far", 8, 2)]);
	const at = (seconds: number) => cutAt({ track, time: ticks(seconds), frameTicks: FRAME })?.clipId ?? null;
	expect([at(0.1), at(2.9), at(3.1), at(5.9)]).toEqual(["b", "b", "c", "c"]);
	// Past the clips, in a gap, and on a clip that touches none.
	expect([at(7), at(9), at(20)]).toEqual([null, null, null]);
	expect(cutAt({ track: { ...track, locked: true } as TimelineTrack, time: ticks(1), frameTicks: FRAME })).toBeNull();
});

test("the Transitions tab is for a selected clip's cut, else the one nearest the playhead on Main, else above it", () => {
	const main = lane([video("a", 0, 2), video("b", 2, 2), video("c", 4, 2)]);
	const above = lane([video("x", 0, 1), video("y", 1, 1)], { id: "above" });
	const captions = lane([text("t1", 0, 1), text("t2", 1, 1)], { id: "captions", type: "text" } as never);
	const target = (tracks: { main: TimelineTrack; overlay: TimelineTrack[] }, playhead: number, selected: Array<[string, string]> = []) =>
		transitionTarget({
			tracks: { ...tracks, audio: [] } as never, playhead: () => ticks(playhead), frameTicks: FRAME,
			selected: selected.map(([trackId, elementId]) => ({ trackId, elementId })),
		})?.join("/") ?? null;
	const both = { main, overlay: [captions, above] };
	expect([target(both, 0), target(both, 3.4)]).toEqual(["track-main/b", "track-main/c"]);
	// Into the selected clip; the first clip has only the cut out of it.
	expect(target(both, 6, [["track-main", "b"]])).toBe("track-main/b");
	expect(target(both, 6, [["track-main", "a"]])).toBe("track-main/b");
	expect(target(both, 6, [["above", "y"]])).toBe("above/y");
	// A selected caption does not take the tab away from the video.
	expect(target(both, 6, [["captions", "t2"]])).toBe("track-main/c");
	expect(target({ main: lane([video("a", 0, 2)]), overlay: [captions, above] }, 0)).toBe("above/y");
	expect(target({ main: lane([video("a", 0, 2)]), overlay: [captions] }, 0)).toBeNull();
});

test("the Transitions tab puts a tile at its cut with one click, says why one cannot go there, and its tiles can be dragged", async () => {
	const { toast: shown } = await import("sonner");
	const failed = spyOn(shown, "error").mockImplementation(() => "" as never);
	restore.push(() => failed.mockRestore());
	const editor = await openTimeline([compound("a", 0, 2), video("b", 2, 2)]);
	const show = () => act(async () => { root?.render(<LocaleProvider initialLocale="en" initialStyle="premiere"><TransitionsView /></LocaleProvider>); });
	await show();
	expect(dom.document.body.textContent).toContain("Into “b”");
	await press("[data-transition-kind='flash']");
	expect(spanOf(editor)?.type).toBe("flash");
	expect(pressed()).toEqual(["White flash", "Even"]);
	await act(async () => { editor.command.undo(); });
	expect(spanOf(editor)).toBeUndefined();
	// The compound clip has nothing past its end: a crossfade looks off, but a click says why.
	const crossfade = dom.document.querySelector("[data-transition-kind='crossfade']") as unknown as HTMLButtonElement;
	expect([crossfade.disabled, crossfade.getAttribute("aria-disabled"), crossfade.getAttribute("draggable")]).toEqual([false, "true", "true"]);
	await press("[data-transition-kind='crossfade']");
	expect(spanOf(editor)).toBeUndefined();
	expect(failed).toHaveBeenCalledTimes(1);
	// Dragged: the timeline learns which kind it is, until the drag ends.
	const drag = (type: string) => act(async () => {
		const event = new dom.Event(type, { bubbles: true });
		Object.defineProperty(event, "dataTransfer", { value: { setData() {}, effectAllowed: "" } });
		crossfade.dispatchEvent(event as never);
	});
	await drag("dragstart");
	expect(editor.timeline.dragSource.getActive()).toMatchObject({ type: "transition", transition: "crossfade" });
	await drag("dragend");
	expect(editor.timeline.dragSource.getActive()).toBeNull();
	// One clip alone: nothing to pick, and the tab says what is missing.
	await act(async () => { editor.timeline.deleteElements({ elements: [{ trackId: "track-main", elementId: "b" }] }); });
	expect(dom.document.querySelector("[data-transitions-empty]")?.textContent).toContain("Put two clips next to each other");
	expect([...dom.document.querySelectorAll("[data-transition-kind]")].every((tile) => (tile as unknown as HTMLButtonElement).disabled)).toBe(true);
});

test("the shortcut puts the kind picked last at the nearest cut, one Undo step, and says when there is nothing to do", async () => {
	const editor = await openTimeline([video("a", 0, 2), video("b", 2, 2), video("c", 4, 2)]);
	const t = createTranslator("en");
	const add = () => addLastTransition({ editor, t, style: "premiere" });
	const kinds = () => ["b", "c"].map((elementId) => clipTransitionOf({ tracks: editor.scenes.getActiveScene().tracks, elementId })?.type ?? null);
	const info = spyOn(toast, "info").mockImplementation(() => "");
	const time = spyOn(editor.playback, "getCurrentTime").mockImplementation(() => ticks(3.6));
	restore.push(() => info.mockRestore(), () => time.mockRestore());
	// Nothing picked yet: a crossfade.
	await add();
	expect(kinds()).toEqual([null, "crossfade"]);
	// Nothing gets selected: at the next cut the key is for that one.
	expect(editor.selection.getSelectedElements()).toEqual([]);
	await add();
	expect(info).toHaveBeenLastCalledWith("This cut already has Crossfade.", { id: "add-transition" });
	editor.command.undo();
	expect(kinds()).toEqual([null, null]);
	// The kind picked last, at a selected clip's cut before the nearest one; it takes the place of another kind.
	await press('[data-transition-kind="dip"]');
	editor.selection.setSelectedElements({ elements: [{ trackId: "track-main", elementId: "c" }] });
	await add();
	expect(kinds()).toEqual(["dip", "dip"]);
	await press('[data-transition-kind="none"]');
	expect(kinds()).toEqual([null, "dip"]);
	editor.selection.clearSelection();
	time.mockImplementation(() => 0 as never);
	await add();
	expect(kinds()).toEqual(["dip", "dip"]);
	// No cut at all.
	editor.scenes.setScenes({ scenes: [{ ...scene("main", { overlay: [], audio: [], main: lane([video("a", 0, 2)]) } as never), isMain: true }], activeSceneId: "main" });
	await add();
	expect(info).toHaveBeenLastCalledWith(t("transitionMenu.needsTwoClips"), { id: "add-transition" });
});

test("the ⇄ at a cut stays while its picker is open, once a transition is picked there", async () => {
	const track = lane([video("a", 0, 2), video("b", 2, 2)]);
	const { createRoot } = await import("react-dom/client");
	root = createRoot(dom.document.body.appendChild(dom.document.createElement("div")) as never);
	const draw = (withTransition: string[], selected: string[] = []) => act(async () => {
		root?.render(
			<LocaleProvider initialLocale="en">
				<CutTransitionButtons track={track} withTransition={new Set(withTransition)} selectedIds={new Set(selected)} zoomLevel={1} windowStart={0} windowEnd={ticks(10)} />
			</LocaleProvider>,
		);
	});
	const cut = () => dom.document.querySelector("[data-cut-transition='b']") as unknown as HTMLElement | null;
	await draw([]);
	expect(cut()?.getAttribute("aria-label")).toBe("Add a transition at this cut");
	expect(cut()?.className).toContain("group-hover/row:opacity-100");
	await act(async () => { cut()?.click(); });
	expect(cut()?.getAttribute("data-state")).toBe("open");
	// A transition picked, which selects the clip: the picker keeps its place, shown, until it closes.
	await draw(["b"], ["b"]);
	expect(cut()).not.toBeNull();
	expect(cut()?.className).not.toContain("hidden");
	expect(cut()?.className).not.toContain("opacity-0");
	await act(async () => { cut()?.click(); });
	expect(cut()).toBeNull();
});

test("a ⇄ whose picker was open when it left the view is not kept", async () => {
	const track = lane([video("a", 0, 2), video("b", 2, 2)]);
	const { createRoot } = await import("react-dom/client");
	root = createRoot(dom.document.body.appendChild(dom.document.createElement("div")) as never);
	const draw = (withTransition: string[], windowStart: number) => act(async () => {
		root?.render(
			<LocaleProvider initialLocale="en">
				<CutTransitionButtons track={track} withTransition={new Set(withTransition)} zoomLevel={1} windowStart={windowStart} windowEnd={ticks(10)} />
			</LocaleProvider>,
		);
	});
	const cut = () => dom.document.querySelector("[data-cut-transition='b']") as unknown as HTMLElement | null;
	await draw([], 0);
	await act(async () => { cut()?.click(); });
	expect(cut()?.getAttribute("data-state")).toBe("open");
	// Scrolled away while open; a transition added there from the clip's menu meanwhile.
	await draw([], ticks(5));
	expect(cut()).toBeNull();
	await draw(["b"], 0);
	expect(cut()).toBeNull();
});

test("Apply to every cut gives each cut on the track the same transition, one Undo step", async () => {
	const editor = await openTimeline([video("a", 0, 2), video("b", 2, 2), video("c", 4, 2), video("apart", 7, 1)]);
	await press("[data-transition-kind='dip']");
	await key("[role='slider'][aria-label='Length']", "ArrowLeft");
	expect(spansOf(editor).map(({ clipId, type, duration }) => [clipId, type, duration])).toEqual([["b", "dip", ticks(0.4)]]);
	expect(dom.document.querySelector("[data-transition-apply-all]")?.textContent).toBe("Dip to black at every cut on this track");
	const execute = spyOn(editor.command, "execute");
	restore.push(() => execute.mockRestore());
	await press("[data-transition-apply-all]");
	expect(execute).toHaveBeenCalledTimes(1);
	// The clip apart from the others is at no cut.
	expect(spansOf(editor).map(({ clipId, type, duration }) => [clipId, type, duration]).sort()).toEqual([["b", "dip", ticks(0.4)], ["c", "dip", ticks(0.4)]]);
	expect(editor.selection.getSelectedElements()).toEqual([{ trackId: "track-main", elementId: "b" }]);
	await act(async () => { editor.command.undo(); });
	expect(spansOf(editor).map(({ clipId }) => clipId)).toEqual(["b"]);
});

test("at 25 fps the slider moves on whole frames, and shows the length the transition gets", async () => {
	const editor = await openTimeline(undefined, { numerator: 25, denominator: 1 });
	await press("[data-transition-kind='flash']");
	const thumb = "[role='slider'][aria-label='Length']";
	for (const name of ["ArrowRight", "ArrowLeft", "ArrowLeft", "Home"]) {
		await key(thumb, name);
		const duration = spanOf(editor)?.duration ?? 0;
		expect(duration % ticks(1 / 25)).toBe(0);
		expect(dom.document.querySelector(thumb)?.getAttribute("aria-valuetext")).toBe(`${Math.round((duration / ticks(1)) * 100) / 100} s`);
	}
	// The shortest is a step (three frames, 0.12 s), not 0.1 s that would turn into 0.12 s.
	expect(spanOf(editor)?.duration).toBe(ticks(0.12));
});

test("the picker opens at the transition the clip has when that is below what fits", () => {
	const list = dom.document.createElement("div");
	const tile = (pressed: boolean, bottom: number) => {
		const button = dom.document.createElement("button");
		list.append(button);
		button.setAttribute("aria-pressed", String(pressed));
		button.getBoundingClientRect = () => ({ bottom }) as never;
		return button;
	};
	list.getBoundingClientRect = () => ({ bottom: 400 }) as never;
	const none = tile(true, 100);
	const burn = tile(false, 500);
	showPicked(list as never);
	expect(list.scrollTop).toBe(0);
	none.setAttribute("aria-pressed", "false");
	burn.setAttribute("aria-pressed", "true");
	showPicked(list as never);
	expect(list.scrollTop).toBe(112);
});

test("a clip that is gone gets no picker", async () => {
	const editor = await openTimeline();
	await act(async () => {
		editor.scenes.setScenes({ scenes: [{ ...scene("main", { overlay: [], audio: [], main: lane([text("t", 0, 2)]) } as never), isMain: true }], activeSceneId: "main" });
	});
	expect(dom.document.querySelector("[data-transition-picker]")).toBeNull();
});

test("a transition's block opens its picker where the track can be edited and the clip can take one", () => {
	const span = { clipId: "b", trackId: "track-main", type: "crossfade", cut: ticks(2), start: ticks(2), end: ticks(2.5), duration: ticks(0.5), easing: "linear" } as const;
	const render = (editable: boolean, pickable = ["b"]) =>
		renderToStaticMarkup(<LocaleProvider initialLocale="en"><TransitionSpans spans={[span]} zoomLevel={1} editable={editable} pickable={new Set(pickable)} /></LocaleProvider>);
	expect(render(true)).toContain('aria-label="Change the transition: Crossfade"');
	expect(render(false)).not.toContain("data-transition-open");
	// A locked clip, or one on a hidden track: its block opens nothing.
	expect(render(true, [])).not.toContain("data-transition-open");
});

test("kinds that continue the clip before are off when it has no footage past its end, and the picker says why", async () => {
	await openTimeline([compound("a", 0, 2), video("b", 2, 2)]);
	const kind = (type: string) => dom.document.querySelector(`[data-transition-kind='${type}']`) as unknown as HTMLButtonElement;
	expect(kind("crossfade").disabled).toBe(true);
	expect(kind("wipe").disabled).toBe(true);
	expect(kind("flash").disabled).toBe(false);
	expect(dom.document.querySelector("[data-transition-off-reason]")?.textContent).toBe("The clip before has no footage past its end to continue. Use a flash or dip.");
});

test("a video before with no footage left holds its last frame, and the picker says so", async () => {
	await openTimeline();
	expect(dom.document.querySelector("[data-transition-held]")).toBeNull();
	await press("[data-transition-kind='crossfade']");
	expect(dom.document.querySelector("[data-transition-held]")?.textContent).toBe("The clip before ran out of footage: its last frame stays still.");
});

test("the length stops at the footage the clip before has left, and a longer pick is shortened with a note", async () => {
	const info = spyOn(toast, "info").mockImplementation(() => 0);
	restore.push(() => info.mockRestore());
	const editor = await openTimeline([compound("a", 0, 2, 0.3), video("b", 2, 2)]);
	await press("[data-transition-kind='crossfade']");
	expect(spanOf(editor)).toMatchObject({ type: "crossfade", duration: ticks(0.3) });
	expect(info).toHaveBeenCalledTimes(1);
	expect(info.mock.calls[0][0]).toBe("Shortened to 0.3 s");
	expect(info.mock.calls[0][1]).toMatchObject({ description: "The clip before has no more footage past its end." });
	expect(dom.document.querySelector("[role='slider'][aria-label='Length']")?.getAttribute("aria-valuemax")).toBe("0.3");
	expect(dom.document.querySelector("[data-transition-footage-limit]")?.textContent).toBe("Up to 0.3 s: the clip before has no more footage");
	// A flash needs no footage.
	await press("[data-transition-kind='flash']");
	expect(dom.document.querySelector("[data-transition-footage-limit]")).toBeNull();
	expect(info).toHaveBeenCalledTimes(1);
});

test("a block's new length keeps the transition's settings", async () => {
	const editor = await openTimeline([{ ...video("a", 0, 2), trimEnd: ticks(1) }, video("b", 2, 2)]);
	await press("[data-transition-kind='wipe']");
	await press("[data-transition-setting-value='direction:right']");
	const own = () => clipTransitionOf({ tracks: editor.scenes.getActiveScene().tracks, elementId: "b" });
	expect(own()).toMatchObject({ type: "wipe", duration: 0.5, params: { direction: "right", feather: 20 } });
	await act(async () => {
		root?.render(<LocaleProvider initialLocale="en" initialStyle="premiere"><TransitionSpans spans={spansOf(editor)} zoomLevel={1} editable pickable={new Set(["b"])} /></LocaleProvider>);
	});
	await key("[data-transition-handle='right']", "ArrowRight");
	expect(own()?.duration).toBeCloseTo(0.5 + 1 / 30, 5);
	expect(own()).toMatchObject({ type: "wipe", params: { direction: "right", feather: 20 } });
});

test("More transitions… opens the picker at the clip's start, also with no cut to open it from", async () => {
	const track = lane([video("a", 0, 2), video("b", 3, 2)]);
	const { createRoot } = await import("react-dom/client");
	root = createRoot(dom.document.body.appendChild(dom.document.createElement("div")) as never);
	const draw = (shown: TimelineTrack) => act(async () => {
		root?.render(<LocaleProvider initialLocale="en"><RequestedTransitionPicker track={shown} zoomLevel={1} /></LocaleProvider>);
	});
	const anchor = () => dom.document.querySelector("[data-transition-picker-anchor]") as unknown as HTMLElement | null;
	await draw(track);
	expect(anchor()).toBeNull();
	// Asked for a clip on another track: not this row's.
	await act(async () => { useTransitionPickerRequest.setState({ clip: { trackId: "elsewhere", elementId: "b" } }); });
	expect(anchor()).toBeNull();
	await act(async () => { useTransitionPickerRequest.setState({ clip: { trackId: "track-main", elementId: "b" } }); });
	expect(anchor()?.getAttribute("data-transition-picker-anchor")).toBe("b");
	expect(anchor()?.style.left).toBe("150px");
	// Its clip gone (undone, deleted): the request goes too.
	await draw(lane([video("a", 0, 2)]));
	expect(anchor()).toBeNull();
	expect(useTransitionPickerRequest.getState().clip).toBeNull();
});
