import { afterAll, afterEach, beforeAll, describe, expect, test } from "bun:test";
import { Window } from "happy-dom";
import { act } from "react";
import type { Root } from "react-dom/client";
import { Filmstrips, type Stretch } from "@/media/filmstrip";
import type { VideoElement } from "@/timeline";
import { TICKS_PER_SECOND } from "@/wasm/ticks";

const { ClipFilmstrip, tileAspectRatio, tileStretch } = await import("./clip-filmstrip");

class FakeObserver {
	observe() {}
	disconnect() {}
	unobserve() {}
}

const dom = new Window();
const globals = {
	window: dom, document: dom.document, navigator: dom.navigator, Node: dom.Node, HTMLElement: dom.HTMLElement,
	IntersectionObserver: FakeObserver, ResizeObserver: FakeObserver,
	requestAnimationFrame: (run: () => void) => setTimeout(run, 0), cancelAnimationFrame: (id: number) => clearTimeout(id),
	IS_REACT_ACT_ENVIRONMENT: true,
};
const originals = Object.keys(globals).map((key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)] as const);
/** The pictures drawn since the canvas was last emptied. */
let drawn: unknown[] = [];
let root: Root | null = null;

beforeAll(() => {
	for (const [key, value] of Object.entries(globals)) Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
	dom.HTMLCanvasElement.prototype.getContext = (() => {
		drawn = [];
		return { fillRect() {}, drawImage: (image: unknown) => drawn.push(image) };
	}) as never;
	// Every box is the clip's, 400 px wide; the timeline shows its first 200.
	dom.HTMLElement.prototype.getBoundingClientRect = function (this: { dataset: DOMStringMap }) {
		return { left: 0, right: this.dataset.filmstrip === undefined ? 200 : 400, top: 0, bottom: 40, width: 400, height: 40 } as never;
	};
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
	dom.document.body.innerHTML = "";
});

const seconds = (value: number) => value * TICKS_PER_SECOND;
const clip = (extra: Partial<VideoElement> = {}) => ({ type: "video", trimStart: seconds(60), duration: seconds(40), ...extra }) as VideoElement;
const picture = (name: string) => ({ name, width: 114, height: 64, close() {} }) as unknown as ImageBitmap;
const wait = (ms: number) => act(async () => { await new Promise((resolve) => setTimeout(resolve, ms)); });

async function show({ strips, file, request }: { strips: Filmstrips; file: object; request: (stretches: Stretch[]) => () => void }) {
	const { createRoot } = await import("react-dom/client");
	const host = dom.document.createElement("div");
	host.setAttribute("style", "overflow: auto");
	dom.document.body.appendChild(host);
	root = createRoot(host as never);
	await act(async () => {
		root?.render(<ClipFilmstrip element={clip()} file={file} strips={strips} request={request} tileWidth={50} height={40} pixelsPerSecond={10} />);
	});
	return host;
}

describe("a video clip's pictures on the timeline", () => {
	test("each tile stands for its own stretch of the recording, trim and speed included", () => {
		const tile = { index: 1, tileWidth: 50, boxWidth: 400, pixelsPerSecond: 10 };
		expect(tileStretch({ element: clip(), ...tile })).toEqual({ from: 65, to: 70 });
		expect(tileStretch({ element: clip({ retime: { rate: 2 } }), ...tile })).toEqual({ from: 70, to: 80 });
		// The last tile ends with the clip.
		expect(tileStretch({ element: clip(), ...tile, index: 7, boxWidth: 370 })).toEqual({ from: 95, to: 97 });
	});

	test("a tile is as wide as the media, a square for a tall one", () => {
		expect(tileAspectRatio({ width: 1440, height: 1080 })).toBeCloseTo(4 / 3);
		expect(tileAspectRatio({ width: 1080, height: 1920 })).toBe(1);
		expect(tileAspectRatio({ width: 5000, height: 1000 })).toBeCloseTo(16 / 9);
		expect(tileAspectRatio({})).toBeCloseTo(16 / 9);
	});

	test("only the tiles in view are asked for, once the timeline stands still, and drawn as they come in", async () => {
		const strips = new Filmstrips();
		const file = {};
		const asked: Stretch[][] = [];
		let stopped = 0;
		const host = await show({ strips, file, request: (stretches) => { asked.push(stretches); return () => stopped++; } });
		expect(asked).toHaveLength(0);
		await wait(180);
		expect(asked).toEqual([[{ from: 60, to: 65 }, { from: 65, to: 70 }, { from: 70, to: 75 }, { from: 75, to: 80 }]]);

		const [first, third] = [picture("first"), picture("third")];
		strips.add(file, { from: 60, to: 60.04, image: first });
		strips.add(file, { from: 72, to: 72.04, image: third });
		await wait(20);
		// The tiles still to come show the closest there is.
		expect(drawn).toEqual([first, first, third, third]);
		// What is being read goes on: it is neither stopped nor asked for again.
		host.dispatchEvent(new dom.Event("scroll"));
		await wait(180);
		expect(stopped).toBe(0);
		expect(asked).toHaveLength(1);
	});

	test("a clip taken off the timeline calls off what was asked for it", async () => {
		let stopped = 0;
		await show({ strips: new Filmstrips(), file: {}, request: () => () => stopped++ });
		await wait(180);
		await act(async () => { root?.unmount(); });
		root = null;
		expect(stopped).toBe(1);
	});
});
