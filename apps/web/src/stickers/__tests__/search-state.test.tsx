import { afterAll, afterEach, beforeAll, expect, mock, spyOn, test } from "bun:test";
import { Window } from "happy-dom";
import { act } from "react";
import type { Root } from "react-dom/client";
import type { StickerBrowseResult } from "../types";

mock.module("@/services/renderer/compositor/wasm-compositor", () => ({ wasmCompositor: {} }));
mock.module("@/services/renderer/gpu-renderer", () => ({
	gpuRenderer: {}, initializeGpuRenderer: async () => {}, isGpuAvailable: () => false,
}));
// Loaded before the globals below: some modules choose their code by the presence of a document.
const { EditorCore } = await import("@/core");
const { useStickersStore, STICKER_SEARCH_DELAY_MS } = await import("../stickers-store");
const { stickersRegistry } = await import("../registry");
const { StickersView } = await import("../components/assets-view");
const { LocaleProvider } = await import("@/i18n/provider");

const dom = new Window({ url: "http://127.0.0.1:3000/editor/p" });
const globals = {
	window: dom,
	document: dom.document,
	navigator: dom.navigator,
	Node: dom.Node,
	HTMLElement: dom.HTMLElement,
	HTMLInputElement: dom.HTMLInputElement,
	IS_REACT_ACT_ENVIRONMENT: true,
};
const originals = Object.keys(globals).map((key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)] as const);
const initial = useStickersStore.getState();
const realFetch = globalThis.fetch;
let root: Root | null = null;
/** No request leaves the test: each test answers the providers' fetches itself. */
let answer: (url: string) => Promise<Response> = async () => { throw new Error("offline"); };

beforeAll(() => {
	for (const [key, value] of Object.entries(globals)) Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
	globalThis.fetch = ((url: string) => answer(String(url))) as typeof fetch;
});
afterAll(async () => {
	globalThis.fetch = realFetch;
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
	mock.restore();
	answer = async () => { throw new Error("offline"); };
	useStickersStore.setState(initial, true);
	EditorCore.reset();
});

const browse: StickerBrowseResult = {
	sections: [{ id: "popular", title: "Browse arrows", items: [] }],
} as never;

async function mount() {
	const { createRoot } = await import("react-dom/client");
	root = createRoot(dom.document.body.appendChild(dom.document.createElement("div")) as never);
	await act(async () => { root?.render(<LocaleProvider initialLocale="en"><StickersView /></LocaleProvider>); });
}

test("a failed search on the All tab says so, instead of showing the browse stickers as its results", async () => {
	spyOn(console, "error").mockImplementation(() => {});
	useStickersStore.setState({ selectedCategory: "all", browseContent: browse, viewMode: "browse", browseStickers: async () => {} });
	await useStickersStore.getState().searchStickers({ query: "zqxv" });
	useStickersStore.setState({ searchQuery: "zqxv" });
	await mount();
	const text = dom.document.body.textContent ?? "";
	expect(text).toContain("The sticker search failed");
	expect(text).not.toContain("Browse arrows");
	expect(dom.document.querySelector("[role='alert'] button")?.textContent).toBe("Retry");
});

test("a slower earlier search does not replace the latest one's results", async () => {
	let finishFirst = () => {};
	const firstDone = new Promise<void>((resolve) => { finishFirst = resolve; });
	answer = async (url) => {
		const query = new URL(url).searchParams.get("query");
		if (query === "ar") await firstDone;
		return Response.json({ icons: [`lucide:${query}`], total: 1 });
	};
	useStickersStore.setState({ selectedCategory: "icons" });
	const first = useStickersStore.getState().searchStickers({ query: "ar" });
	await useStickersStore.getState().searchStickers({ query: "arrow" });
	finishFirst();
	await first;
	expect(useStickersStore.getState().searchResults?.items.map(({ name }) => name)).toEqual(["lucide:arrow"]);
	expect(useStickersStore.getState().isSearching).toBe(false);
});

test("typing a word runs one search, after a short pause", async () => {
	const searches: string[] = [];
	useStickersStore.setState({ browseContent: browse, browseStickers: async () => {}, searchStickers: async ({ query }) => { searches.push(query); } });
	await mount();
	const input = dom.document.querySelector("input") as unknown as HTMLInputElement;
	for (const query of ["a", "ar", "arr", "arro", "arrow"]) {
		await act(async () => {
			Object.getOwnPropertyDescriptor(dom.HTMLInputElement.prototype, "value")!.set!.call(input, query);
			input.dispatchEvent(new dom.Event("input", { bubbles: true }) as unknown as Event);
		});
	}
	expect(searches).toEqual([]);
	await act(async () => { await new Promise((resolve) => setTimeout(resolve, STICKER_SEARCH_DELAY_MS + 50)); });
	expect(searches).toEqual(["arrow"]);
});

test("adding a sticker from the All tab redoes only the Recent row, without asking the providers again", async () => {
	let requests = 0;
	answer = async () => { requests++; throw new Error("offline"); };
	const providerRow = { id: "icons", titleKey: "stickers.icons", items: [], hasMore: true, layout: "row" } as never;
	useStickersStore.setState({ selectedCategory: "all", viewMode: "browse", recentStickers: [], browseContent: { sections: [providerRow] } });
	useStickersStore.getState().addToRecentStickers({ stickerId: "icons:lucide:arrow-up" });
	await new Promise((resolve) => setTimeout(resolve, 10));
	expect(requests).toBe(0);
	const rows = useStickersStore.getState().browseContent?.sections ?? [];
	expect(rows.map(({ id }) => id)).toEqual(["recent", "icons"]);
	expect(rows[0].items.map(({ id }) => id)).toEqual(["icons:lucide:arrow-up"]);
	expect(rows[1]).toBe(providerRow);

	useStickersStore.getState().clearRecentStickers();
	await new Promise((resolve) => setTimeout(resolve, 10));
	expect(requests).toBe(0);
	expect((useStickersStore.getState().browseContent?.sections ?? []).map(({ id }) => id)).toEqual(["icons"]);
});

test("stickers that could not be loaded say so with a Retry, not that there are none", async () => {
	spyOn(console, "error").mockImplementation(() => {});
	useStickersStore.setState({ selectedCategory: "flags", browseContent: null, viewMode: "browse" });
	const failing = spyOn(stickersRegistry.get("flags"), "browse").mockRejectedValue(new Error("offline"));
	await mount();
	await act(async () => { await useStickersStore.getState().browseStickers(); });
	const text = () => dom.document.body.textContent ?? "";
	expect(text()).toContain("The stickers could not be loaded");
	expect(text()).not.toContain("No stickers available");
	failing.mockRestore();
	answer = async () => Response.json({});
	const retry = dom.document.querySelector("[role='alert'] button") as unknown as HTMLButtonElement;
	expect(retry.textContent).toBe("Retry");
	await act(async () => { retry.click(); });
	await act(async () => { await Bun.sleep(5); });
	expect(text()).not.toContain("could not be loaded");
});
