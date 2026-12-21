import { afterAll, afterEach, beforeAll, expect, mock, test } from "bun:test";
import { Window } from "happy-dom";
import { act } from "react";
import type { Root } from "react-dom/client";
import type { FullVersion } from "@/media/full-versions";

mock.module("@/services/renderer/compositor/wasm-compositor", () => ({ wasmCompositor: {} }));
mock.module("@/services/renderer/gpu-renderer", () => ({ gpuRenderer: {}, initializeGpuRenderer: async () => {}, isGpuAvailable: () => false }));
const { LocaleProvider } = await import("@/i18n/provider");
const { useFullVersions } = await import("@/media/full-versions");
const { FullVersionsWindow } = await import("./full-versions-window");

const dom = new Window({ url: "http://localhost:3000/" });
const globals = { window: dom, document: dom.document, navigator: dom.navigator, localStorage: dom.localStorage, Node: dom.Node, HTMLElement: dom.HTMLElement, IS_REACT_ACT_ENVIRONMENT: true };
const originals = Object.keys(globals).map((key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)] as const);
let root: Root | null = null;
beforeAll(() => {
	for (const [key, value] of Object.entries(globals)) Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
});
afterEach(async () => {
	await act(async () => { root?.unmount(); });
	root = null;
	useFullVersions.setState({ items: [], minimized: false });
});
afterAll(async () => {
	await dom.close();
	for (const [key, descriptor] of originals) {
		if (descriptor) Object.defineProperty(globalThis, key, descriptor);
		else delete (globalThis as Record<string, unknown>)[key];
	}
});

const one = (mediaId: string, more: Partial<FullVersion> = {}): FullVersion => ({ mediaId, name: `Video ${mediaId}`, state: "waiting", progress: null, ...more });
const at = (fraction: number, secondsLeft: number | null = null): FullVersion["progress"] => ({ stage: "fetching", fraction, secondsLeft, bytes: null });
async function show(items: FullVersion[]) {
	const { createRoot } = await import("react-dom/client");
	const host = dom.document.createElement("div");
	dom.document.body.replaceChildren(host);
	root = createRoot(host as unknown as HTMLElement);
	await act(async () => {
		useFullVersions.setState({ items });
		root!.render(<LocaleProvider initialLocale="en"><FullVersionsWindow /></LocaleProvider>);
	});
	return host;
}
const names = () => [...dom.document.querySelectorAll("button")].map((button) => button.getAttribute("aria-label"));

test("nothing to fetch shows nothing (#2053)", async () => {
	expect((await show([])).innerHTML).toBe("");
});

test("each download says how it stands, and every button names its video", async () => {
	const host = await show([
		one("a", { state: "fetching", progress: at(0.42, 12) }),
		one("b"),
		one("c", { state: "failed", error: "The full version is not as long as the light one: the video changed on its page" }),
		one("d", { state: "done" }),
	]);
	const rows = [...host.querySelectorAll("[data-full-version]")].map((row) => row.textContent);
	expect(rows[0]).toContain("42%");
	expect(rows[1]).toContain("Waiting for its turn");
	expect(rows[2]).toContain("the video changed on its page.");
	expect(rows[3]).toContain("Now in full quality");
	expect(names()).toEqual([
		"Minimize the full quality download", "Stop, and keep Video a as the light copy", "Stop, and keep Video b as the light copy",
		"Download Video c in full quality again", "Stop, and keep Video c as the light copy",
	]);
});

test("a missing tool leads to Setup; anything else does not", async () => {
	const link = async (error: string) => (await show([one("a", { state: "failed", error })])).querySelector("a")?.getAttribute("href");
	expect(await link("yt-dlp was not found; install it or set BOPENCUT_YTDLP")).toBe("/?tab=setup");
	await act(async () => { root?.unmount(); });
	expect(await link("The fetched video is not there any more")).toBeUndefined();
});

test("it folds into a pill that keeps counting, and opens again", async () => {
	const host = await show([one("a", { state: "fetching", progress: at(0.1) })]);
	await act(async () => { (host.querySelector("button") as unknown as HTMLButtonElement).click(); });
	expect(host.textContent).toBe("Full quality 10%");
	await act(async () => useFullVersions.setState({ items: [one("a", { state: "fetching", progress: at(0.555) })] }));
	expect(host.textContent).toBe("Full quality 55%");
	expect(names()).toEqual(["Show the full quality download"]);
	await act(async () => { (host.querySelector("button") as unknown as HTMLButtonElement).click(); });
	expect(host.querySelector("[data-full-versions=open]")).not.toBeNull();
});
