import { afterAll, beforeAll, expect, test } from "bun:test";
import { Window } from "happy-dom";
import { act } from "react";
import type { MediaAsset } from "@/media/types";
import { LocaleProvider } from "@/i18n/provider";
import { filterMediaItems, hidesAdded, hidesRevealed, isFiltering, mediaBinView, mediaFilterIn, NO_MEDIA_FILTER, offersModels, type MediaFilter } from "./media-filter";
import { MediaFilterBar } from "./media-filter-bar";

const asset = (id: string, name: string, type: MediaAsset["type"]) => ({ id, name, type, file: { name } }) as MediaAsset;
const bin = [asset("a", "Interview take 2.mp4", "video"), asset("b", "interview room tone.wav", "audio"), asset("c", "Logo.png", "image"), asset("d", "B-roll street.mov", "video")];
const filter = (query: string, type: MediaFilter["type"] = "all", knownIds = bin.map(({ id }) => id)): MediaFilter => ({ projectId: "p", query, type, knownIds });
const ids = (items: MediaAsset[]) => items.map(({ id }) => id);

test("the bin is searched by name in any case, and filtered by type (#1433)", () => {
	expect(ids(filterMediaItems({ items: bin, filter: filter("INTERVIEW") }))).toEqual(["a", "b"]);
	expect(ids(filterMediaItems({ items: bin, filter: filter("  interview ", "video") }))).toEqual(["a"]);
	expect(ids(filterMediaItems({ items: bin, filter: filter("", "video") }))).toEqual(["a", "d"]);
	expect(ids(filterMediaItems({ items: bin, filter: filter("", "image") }))).toEqual(["c"]);
	expect(filterMediaItems({ items: bin, filter: filter("nothing") })).toEqual([]);
	// No filter: the same list, not a copy, so the list below is not drawn again.
	expect(filterMediaItems({ items: bin, filter: filter("  ") })).toBe(bin);
	expect(isFiltering(filter(" "))).toBe(false);
	expect(isFiltering(filter("", "audio"))).toBe(true);
});

test("3D models are a type of their own, offered when there is one, and are not among the images (#1892)", () => {
	const withModel = [...bin, asset("m", "Robot.GLB", "image")];
	expect(ids(filterMediaItems({ items: withModel, filter: filter("", "model") }))).toEqual(["m"]);
	expect(ids(filterMediaItems({ items: withModel, filter: filter("", "image") }))).toEqual(["c"]);
	expect(offersModels({ items: withModel, filter: filter("") })).toBe(true);
	expect(offersModels({ items: bin, filter: filter("") })).toBe(false);
	// The type that is on stays, also once its last file is gone.
	expect(offersModels({ items: bin, filter: filter("", "model") })).toBe(true);
});

test("a filter set in one project shows everything in another (#1433)", () => {
	expect(mediaFilterIn({ filter: filter("logo"), projectId: "p" })).toEqual(filter("logo"));
	expect(mediaFilterIn({ filter: filter("logo"), projectId: "q" })).toBe(NO_MEDIA_FILTER);
});

test("the panel shows the drop area for an empty bin, a note when the filter hides every file, else the list (#1433)", () => {
	expect(mediaBinView({ isDragOver: false, binCount: 0, shownCount: 0, filtering: false })).toEqual({ filterBar: false, content: "empty" });
	// One file needs no search; once filtered, the row stays so the filter can be undone.
	expect(mediaBinView({ isDragOver: false, binCount: 1, shownCount: 1, filtering: false })).toEqual({ filterBar: false, content: "list" });
	expect(mediaBinView({ isDragOver: false, binCount: 1, shownCount: 0, filtering: true })).toEqual({ filterBar: true, content: "noMatch" });
	expect(mediaBinView({ isDragOver: false, binCount: 4, shownCount: 2, filtering: true })).toEqual({ filterBar: true, content: "list" });
	expect(mediaBinView({ isDragOver: true, binCount: 4, shownCount: 0, filtering: true })).toEqual({ filterBar: false, content: "empty" });
});

test("a file added since the filter was set that the filter hides is noticed; one it shows is not (#1433)", () => {
	const added = [...bin, asset("e", "boom.mp3", "audio")];
	// Filtered to video, then a sound came in from Sounds: it would seem lost.
	expect(hidesAdded({ filter: filter("", "video"), binItems: added, shownIds: ["a", "d"] })).toBe(true);
	// A new video shows anyway; the files known when the filter was set are filtered as asked.
	expect(hidesAdded({ filter: filter("", "video"), binItems: [...bin, asset("f", "take 3.mp4", "video")], shownIds: ["a", "d", "f"] })).toBe(false);
	expect(hidesAdded({ filter: filter("", "video"), binItems: bin, shownIds: ["a", "d"] })).toBe(false);
	expect(hidesAdded({ filter: filter("", "all"), binItems: added, shownIds: ids(added) })).toBe(false);
});

test("a file to reveal that the filter hides is noticed; one shown or not in the bin is not (#1433)", () => {
	expect(hidesRevealed({ revealId: "c", shownIds: ["a"], binItems: bin, filtering: true })).toBe(true);
	expect(hidesRevealed({ revealId: "a", shownIds: ["a"], binItems: bin, filtering: true })).toBe(false);
	expect(hidesRevealed({ revealId: "gone", shownIds: ["a"], binItems: bin, filtering: true })).toBe(false);
	expect(hidesRevealed({ revealId: "c", shownIds: ["a"], binItems: bin, filtering: false })).toBe(false);
	expect(hidesRevealed({ revealId: null, shownIds: ["a"], binItems: bin, filtering: true })).toBe(false);
});

const dom = new Window();
const globals = { window: dom, document: dom.document, navigator: dom.navigator, Node: dom.Node, HTMLElement: dom.HTMLElement, IS_REACT_ACT_ENVIRONMENT: true };
const originals = Object.keys(globals).map((key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)] as const);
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

test("the search row reports what is typed and the type chosen, in the page's language (#1433)", async () => {
	// Loaded once the page globals are set: React DOM's client reads them when it loads.
	const { createRoot } = await import("react-dom/client");
	const container = dom.document.createElement("div");
	dom.document.body.appendChild(container);
	const root = createRoot(container as unknown as Element);
	const changes: Pick<MediaFilter, "query" | "type">[] = [];
	const render = async (current: MediaFilter) => {
		await act(async () => root.render(
			<LocaleProvider initialLocale="id"><MediaFilterBar filter={current} hasModels={current.type === "model"} onChange={(next) => changes.push(next)} /></LocaleProvider>,
		));
	};
	try {
		await render(filter("", "all"));
		const input = container.querySelector("input") as unknown as HTMLInputElement;
		expect(input.getAttribute("aria-label")).toBe("Cari media menurut nama");
		await act(async () => {
			Object.getOwnPropertyDescriptor(dom.HTMLInputElement.prototype, "value")!.set!.call(input, "logo");
			input.dispatchEvent(new dom.Event("input", { bubbles: true }) as never);
		});
		expect(changes.at(-1)).toEqual({ query: "logo", type: "all" });
		const buttons = () => [...container.querySelectorAll("button")].map((node) => node as unknown as HTMLButtonElement);
		expect(buttons().map((node) => node.textContent)).toEqual(["Semua", "Video", "Audio", "Gambar"]);
		await act(async () => buttons().find((node) => node.textContent === "Gambar")!.click());
		expect(changes.at(-1)).toEqual({ query: "", type: "image" });
		await render(filter("", "model"));
		expect(buttons().map((node) => node.textContent)).toEqual(["Semua", "Video", "Audio", "Gambar", "3D"]);
		// The type that is on, chosen again, stays on.
		await render(filter("logo", "image"));
		const count = changes.length;
		await act(async () => buttons().find((node) => node.textContent === "Gambar")!.click());
		expect(changes).toHaveLength(count);
	} finally {
		await act(async () => root.unmount());
		container.remove();
	}
});

test("the Media panel lists the filtered files and drops the filter for an import or a hidden file to reveal (#1433)", async () => {
	const source = (await Bun.file(new URL("./views/assets.tsx", import.meta.url)).text()).replace(/\r\n/g, "\n");
	expect(source).toContain("() => filterMediaItems({ items: binItems, filter: mediaFilter }),");
	expect(source).toContain("const mediaFilter = mediaFilterIn({ filter: storedFilter, projectId });");
	expect(source).toContain("\t\tclearMediaFilter();\n\t\tsetIsProcessing(true);");
	expect(source).toContain("onChange={(next) => setMediaFilter({ ...next, projectId, knownIds: binItems.map(({ id }) => id) })}");
	expect(source).toContain("hidesAdded({ filter: mediaFilter, binItems, shownIds: orderedMediaIds });");
	expect(source).toContain("if (filterHides) clearMediaFilter();");
	expect(source).toContain("{view.filterBar && (\n\t\t\t\t\t<MediaFilterBar");
	expect(source).toContain("orderedIds={orderedMediaIds}");
	expect(source).toContain("items={filteredMediaItems}");
	expect(source).toContain(") : view.content === \"noMatch\" ? (\n\t\t\t\t\t<>\n\t\t\t\t\t{isProcessing && <ImportProgress");
});
