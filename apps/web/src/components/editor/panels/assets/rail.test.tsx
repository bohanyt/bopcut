import { afterAll, afterEach, beforeAll, beforeEach, expect, mock, spyOn, test } from "bun:test";
import { Window } from "happy-dom";
import { act, type ReactNode } from "react";
import type { Root } from "react-dom/client";
import type { Candidates } from "@/candidates/candidates";

mock.module("@/services/renderer/compositor/wasm-compositor", () => ({ wasmCompositor: {} }));
mock.module("@/services/renderer/gpu-renderer", () => ({
	gpuRenderer: {}, initializeGpuRenderer: async () => {}, isGpuAvailable: () => false,
}));
// Loaded before the globals below: some modules choose their code by the presence of a document.
const { EditorCore } = await import("@/core");
const { LocaleProvider } = await import("@/i18n/provider");
const { TooltipProvider } = await import("@/components/ui/tooltip");
const { buildNewProject } = await import("@/project/create");
const { TabBar } = await import("./tabbar");
const { PlaceSwitch } = await import("./place-switch");
const { PanelView, InSharedPlace } = await import("./views/base-panel");
const { TAB_KEYS, railEntryOf, railFor, useAssetsPanelStore } = await import("./assets-panel-store");
const { candidatesListOpened, resetWaitingCandidates, useWaitingCount, waitingGoals } = await import("@/candidates/waiting");
const { tabStreamMessage } = await import("@/agent/tab-stream");
const { EDITOR_STYLES } = await import("@/editor/editor-style");

const dom = new Window();
const globals = {
	window: dom,
	document: dom.document,
	navigator: dom.navigator,
	Node: dom.Node,
	HTMLElement: dom.HTMLElement,
	ResizeObserver: class { observe() {} disconnect() {} },
	getComputedStyle: dom.getComputedStyle.bind(dom),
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
beforeEach(() => {
	resetWaitingCandidates();
	useAssetsPanelStore.setState({ activeTab: "media", lastInPlace: {} });
});
afterEach(async () => {
	if (root) await act(async () => { root?.unmount(); });
	root = null;
	for (const undo of restore.splice(0)) undo();
	dom.document.body.innerHTML = "";
	EditorCore.reset();
});

async function mount(node: ReactNode, style: (typeof EDITOR_STYLES)[number] = "bopcut") {
	const { createRoot } = await import("react-dom/client");
	root = createRoot(dom.document.body.appendChild(dom.document.createElement("div")) as never);
	await act(async () => { root?.render(<LocaleProvider initialLocale="en" initialStyle={style}><TooltipProvider>{node}</TooltipProvider></LocaleProvider>); });
}
const click = (selector: string) => act(async () => { (dom.document.querySelector(selector) as unknown as HTMLElement).click(); });
const railLabels = () => [...dom.document.querySelectorAll("[data-rail]")].map((tab) => tab.getAttribute("aria-label"));

/** A project open, and the candidates the server keeps for it; reads are counted. */
function withCandidates(candidates: Candidates) {
	const editor = EditorCore.getInstance();
	editor.save.stop();
	const markDirty = spyOn(editor.save, "markDirty").mockImplementation(() => {});
	restore.push(() => markDirty.mockRestore());
	editor.project.setActiveProject({ project: buildNewProject({ name: "Rail" }) });
	const reads: string[] = [];
	const fetchSpy = spyOn(globalThis, "fetch").mockImplementation((async (url: string) => {
		reads.push(String(url));
		return Response.json(candidates);
	}) as never);
	restore.push(() => fetchSpy.mockRestore());
	return reads;
}
const goal = (goalId: string, rejected: boolean[]) => ({
	goalId, label: goalId, target: { start: 0 }, proposedAt: "",
	candidates: rejected.map((no, index) => ({ id: `${goalId}-${index}`, type: "video" as const, title: "clip", path: "a.mp4", rejected: no })),
});

test("every style's rail holds every tab once; bopcut, Premiere Pro and After Effects have five places", () => {
	for (const style of EDITOR_STYLES) {
		const rail = railFor(style);
		expect(rail.flatMap((entry) => entry.tabs).sort()).toEqual([...TAB_KEYS].sort());
	}
	for (const style of ["bopcut", "premiere", "after-effects"] as const) {
		expect(railFor(style).map((entry) => [entry.key, ...entry.tabs])).toEqual([
			["media", "media", "stickers"],
			["text", "text", "templates", "captions"],
			["sounds", "sounds"],
			["effects", "effects", "transitions"],
			["ai", "brief", "candidates"],
		]);
	}
	// CapCut and Filmora have theirs in their own order; CapCut's text templates are in Text.
	expect(railFor("capcut").map((entry) => entry.tabs.join("+"))).toEqual(["media", "sounds", "text+templates", "stickers", "effects", "transitions", "captions", "brief+candidates"]);
	// DaVinci Resolve's Effects library has the transitions and titles too.
	expect(railFor("resolve").map((entry) => entry.tabs.join("+"))).toEqual(["media+stickers", "transitions+templates+text+effects", "sounds", "captions", "brief+candidates"]);
	expect(railFor("filmora").map((entry) => entry.tabs.join("+"))).toEqual(["media", "sounds", "text", "templates", "transitions", "effects", "stickers", "captions", "brief+candidates"]);
	expect(railEntryOf(railFor("bopcut"), "captions").key).toBe("text");
});

test("a place opens the tab last open in it", async () => {
	await mount(<TabBar />);
	expect(railLabels()).toEqual(["Media", "Text", "Sounds", "Effects", "AI"]);
	await act(async () => { useAssetsPanelStore.getState().setActiveTab("captions"); });
	await act(async () => { useAssetsPanelStore.getState().setActiveTab("media"); });
	await click("[data-rail='text']");
	expect(useAssetsPanelStore.getState().activeTab).toBe("captions");
	// Choosing the open place again keeps its tab.
	await click("[data-rail='text']");
	expect(useAssetsPanelStore.getState().activeTab).toBe("captions");
	await click("[data-rail='ai']");
	expect(useAssetsPanelStore.getState().activeTab).toBe("brief");
	expect(dom.document.querySelector("[data-rail='ai']")?.getAttribute("aria-selected")).toBe("true");
});

test("showing a file in Media counts as the last tab open there", async () => {
	await mount(<TabBar />);
	await act(async () => { useAssetsPanelStore.getState().setActiveTab("stickers"); });
	await act(async () => { useAssetsPanelStore.getState().requestRevealMedia("clip-1"); });
	await act(async () => { useAssetsPanelStore.getState().setActiveTab("text"); });
	await click("[data-rail='media']");
	expect(useAssetsPanelStore.getState().activeTab).toBe("media");
	// Choosing a tab already remembered keeps the same memory.
	const memory = useAssetsPanelStore.getState().lastInPlace;
	await act(async () => { useAssetsPanelStore.getState().setActiveTab("media"); });
	expect(useAssetsPanelStore.getState().lastInPlace).toBe(memory);
});

test("the CapCut and Filmora styles name their tabs in a row on top; left and right move in it", async () => {
	await mount(<TabBar />, "capcut");
	const list = () => dom.document.querySelector("[role='tablist']")!;
	const names = () => [...dom.document.querySelectorAll("[data-rail]")].map((tab) => tab.textContent);
	expect(list().getAttribute("aria-orientation")).toBe("horizontal");
	expect(names()).toEqual(["Media", "Audio", "Text", "Stickers", "Effects", "Transitions", "Captions", "AI"]);
	const press = (key: string) => act(async () => { list().dispatchEvent(new dom.KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }) as never); });
	await press("ArrowRight");
	expect(useAssetsPanelStore.getState().activeTab).toBe("sounds");
	await press("ArrowDown");
	expect(useAssetsPanelStore.getState().activeTab).toBe("sounds");
	await press("End");
	expect(useAssetsPanelStore.getState().activeTab).toBe("brief");
	await click("[data-rail='captions']");
	expect(useAssetsPanelStore.getState().activeTab).toBe("captions");
	await act(async () => { root?.unmount(); });
	await mount(<TabBar />, "filmora");
	expect(names()).toEqual(["Media", "Audio", "Text", "Titles", "Transitions", "Effects", "Stickers", "Captions", "AI"]);
	await act(async () => { root?.unmount(); });
	await mount(<TabBar />);
	expect(list().getAttribute("aria-orientation")).toBe("vertical");
});

test("a shared place's tabs sit side by side; arrows move between them", async () => {
	await act(async () => { useAssetsPanelStore.getState().setActiveTab("text"); });
	await mount(<PlaceSwitch entry={railEntryOf(railFor("bopcut"), "text")} />);
	const list = dom.document.querySelector("[role='tablist']")!;
	expect(list.getAttribute("aria-label")).toBe("Text");
	const tabs = () => [...dom.document.querySelectorAll("[data-place-tab]")] as unknown as HTMLElement[];
	expect(tabs().map((tab) => [tab.textContent, tab.getAttribute("aria-selected")])).toEqual([["Text", "true"], ["Templates", "false"], ["Captions", "false"]]);
	await click("[data-place-tab='captions']");
	expect(useAssetsPanelStore.getState().activeTab).toBe("captions");
	await act(async () => {
		tabs()[2].dispatchEvent(new dom.KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true, cancelable: true }) as never);
	});
	expect(useAssetsPanelStore.getState().activeTab).toBe("text");
	expect(dom.document.activeElement as unknown).toBe(tabs()[0]);
});

test("in a shared place a panel's header drops its title (the switch names it) and keeps its buttons", async () => {
	await mount(
		<InSharedPlace.Provider value>
			<PanelView title="Captions" actions={<button type="button">Import</button>}>body</PanelView>
			<PanelView title="Text">body</PanelView>
		</InSharedPlace.Provider>,
	);
	expect(dom.document.body.textContent).not.toContain("Captions");
	expect(dom.document.body.textContent).not.toContain("Text");
	expect(dom.document.querySelector("button")?.textContent).toBe("Import");
	await act(async () => { root?.render(<PanelView title="Effects">body</PanelView>); });
	expect(dom.document.body.textContent).toContain("Effects");
});

test("goals waiting for a pick: one with an open candidate and none picked", () => {
	const candidates = {
		goals: [goal("open", [false, true]), goal("picked", [false]), goal("all-rejected", [true])],
		decisions: [{ at: "", goalId: "picked", candidateId: "picked-0", action: "pick" as const }],
	};
	expect(waitingGoals(candidates)).toBe(1);
	expect(waitingGoals({ goals: [], decisions: [] })).toBe(0);
	// Cards proposed again after a pick wait again; a pick after them does not.
	const again = { ...goal("again", [false]), proposedAt: "2026-01-02T10:00:00.000Z" };
	const pickAt = (at: string) => [{ at, goalId: "again", candidateId: "again-0", action: "pick" as const }];
	expect(waitingGoals({ goals: [again], decisions: pickAt("2026-01-02T09:00:00.000Z") })).toBe(1);
	expect(waitingGoals({ goals: [again], decisions: pickAt("2026-01-02T11:00:00.000Z") })).toBe(0);
});

test("a count read for a project no longer open is dropped", async () => {
	withCandidates({ goals: [], decisions: [], recordings: [] });
	const projectId = EditorCore.getInstance().project.getActiveOrNull()?.metadata.id ?? null;
	let answer: (response: Response) => void = () => {};
	const late = spyOn(globalThis, "fetch").mockImplementation((() => new Promise<Response>((resolve) => { answer = resolve; })) as never);
	restore.push(() => late.mockRestore());
	await mount(<TabBar />);
	await act(async () => { root?.unmount(); });
	await act(async () => { answer(Response.json({ goals: [goal("late", [false])], decisions: [] })); });
	function Count() {
		return <span data-count>{useWaitingCount(projectId)}</span>;
	}
	await mount(<Count />);
	expect(dom.document.querySelector("[data-count]")?.textContent).toBe("0");
});

test("the AI place shows how many goals wait for a pick; read as the panel opens and on focus, not while the list reads", async () => {
	const reads = withCandidates({ goals: [goal("intro", [false]), goal("outro", [false, false])], decisions: [], recordings: [] });
	await mount(<TabBar />);
	await act(async () => {});
	expect(reads).toHaveLength(1);
	expect(dom.document.querySelector("[data-rail='ai'] [data-count-badge]")?.textContent).toBe("2");
	expect(dom.document.querySelector("[data-rail='ai']")?.getAttribute("aria-label")).toBe("AI, waiting for a pick: 2");
	expect(dom.document.querySelector("[data-rail='media'] [data-count-badge]")).toBeNull();

	await act(async () => { dom.dispatchEvent(new dom.Event("focus") as never); });
	expect(reads).toHaveLength(2);
	// The candidates list is open: it reads them itself.
	const closed = candidatesListOpened();
	await act(async () => { dom.dispatchEvent(new dom.Event("focus") as never); });
	expect(reads).toHaveLength(2);
	closed();
});

test("a recording in Media with moments that wait counts as one; the server's word brings the count at once", async () => {
	const moment = { id: "a", start: 1, end: 9, title: "Scared", by: "agent" as const };
	const reads = withCandidates({ goals: [goal("intro", [false])], decisions: [], recordings: [
		{ mediaId: "talk", proposedAt: "", moments: [moment, { ...moment, id: "b" }] }, { mediaId: "deleted", proposedAt: "", moments: [moment] }, { mediaId: "judged", proposedAt: "", moments: [{ ...moment, by: "person" }] },
	] });
	const editor = EditorCore.getInstance();
	editor.media.setAssets({ assets: ["talk", "judged"].map((id) => ({ id, name: id, type: "video", duration: 60 })) as never });
	await mount(<TabBar />);
	await act(async () => {});
	expect(dom.document.querySelector("[data-rail='ai'] [data-count-badge]")?.textContent).toBe("2");
	await act(async () => { tabStreamMessage(editor.project.getActive().metadata.id, "candidates", {}); });
	expect(reads).toHaveLength(2);
	await act(async () => { editor.media.setAssets({ assets: [] }); });
	expect(dom.document.querySelector("[data-rail='ai'] [data-count-badge]")?.textContent).toBe("1");
});
