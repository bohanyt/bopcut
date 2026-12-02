import { afterAll, afterEach, beforeAll, describe, expect, spyOn, test } from "bun:test";
import { Window } from "happy-dom";
import { act } from "react";
import type { Root } from "react-dom/client";

const { AudioWaveform, WAVEFORM_NEAR_MARGIN } = await import("./audio-waveform");
const { waveformCache } = await import("@/services/waveform-cache/service");

/** IntersectionObservers the waveform made: the test says when a clip comes near the visible area. */
const observers: { callback: (entries: { isIntersecting: boolean }[]) => void; options?: { root?: unknown; rootMargin?: string }; disconnected: boolean }[] = [];
class FakeIntersectionObserver {
	private readonly entry: (typeof observers)[number];
	constructor(callback: (entries: { isIntersecting: boolean }[]) => void, options?: { root?: unknown; rootMargin?: string }) {
		this.entry = { callback, options, disconnected: false };
		observers.push(this.entry);
	}
	observe() {}
	disconnect() { this.entry.disconnected = true; }
}
class FakeResizeObserver {
	observe() {}
	disconnect() {}
	unobserve() {}
}

const dom = new Window();
const globals = {
	window: dom, document: dom.document, navigator: dom.navigator, Node: dom.Node, HTMLElement: dom.HTMLElement,
	IntersectionObserver: FakeIntersectionObserver, ResizeObserver: FakeResizeObserver,
	requestAnimationFrame: (run: () => void) => setTimeout(run, 0), cancelAnimationFrame: (id: number) => clearTimeout(id),
	IS_REACT_ACT_ENVIRONMENT: true,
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
	observers.length = 0;
	dom.document.body.innerHTML = "";
});

async function render(scrolls: boolean) {
	const { createRoot } = await import("react-dom/client");
	const host = dom.document.createElement("div");
	dom.document.body.appendChild(host);
	if (scrolls) host.setAttribute("style", "overflow: auto");
	root = createRoot(host as never);
	await act(async () => {
		root?.render(
			<AudioWaveform sourceKey="media:take" sourceFile={new File(["x"], "take.wav")} pixelsPerSecond={100} timelineLeft={0} clipDurationSec={2} sourceStartSec={0} />,
		);
	});
	return host;
}

describe("a clip's waveform is read only near the visible timeline", () => {
	test("a clip far off screen reads nothing until it is scrolled near, then reads its source once", async () => {
		const read = spyOn(waveformCache, "getSourceSummary").mockImplementation(() => new Promise(() => {}));
		try {
			const host = await render(true);
			const near = observers.find((observer) => observer.options?.rootMargin === WAVEFORM_NEAR_MARGIN);
			expect(near?.options?.root).toBe(host);
			await act(async () => near?.callback([{ isIntersecting: false }]));
			expect(read).not.toHaveBeenCalled();
			await act(async () => near?.callback([{ isIntersecting: true }]));
			expect(read).toHaveBeenCalledTimes(1);
			expect(read.mock.calls[0][0]).toMatchObject({ sourceKey: "media:take" });
			// It stops watching: scrolling away and back reads nothing again.
			expect(near?.disconnected).toBe(true);
			expect(observers.filter((observer) => observer.options?.rootMargin === WAVEFORM_NEAR_MARGIN)).toHaveLength(1);
		} finally {
			read.mockRestore();
		}
	});

	test("outside a scrolling timeline the waveform is read at once", async () => {
		const read = spyOn(waveformCache, "getSourceSummary").mockImplementation(() => new Promise(() => {}));
		try {
			await render(false);
			expect(read).toHaveBeenCalledTimes(1);
		} finally {
			read.mockRestore();
		}
	});
});
