import { afterAll, beforeAll, expect, test } from "bun:test";
import { Window } from "happy-dom";
import { act, Profiler, useRef, useState } from "react";
import { useScrollPosition } from "./use-scroll-position";

const dom = new Window();
let observers = 0;
const globals = {
	window: dom,
	document: dom.document,
	navigator: dom.navigator,
	HTMLElement: dom.HTMLElement,
	requestAnimationFrame: (callback: FrameRequestCallback) => setTimeout(() => callback(0), 0) as unknown as number,
	cancelAnimationFrame: (id: number) => clearTimeout(id),
	ResizeObserver: class { constructor() { observers++; } observe() {} disconnect() {} },
	IS_REACT_ACT_ENVIRONMENT: true,
};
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

test("the ruler, playhead and snap line share one scroll listener and commit a scroll once", async () => {
	const scroller = dom.document.createElement("div") as unknown as HTMLElement;
	let listeners = 0;
	const add = scroller.addEventListener.bind(scroller) as (...args: unknown[]) => void;
	scroller.addEventListener = ((...args: unknown[]) => {
		if (args[0] === "scroll") listeners++;
		return add(...args);
	}) as never;
	const seen: number[][] = [[], [], []];
	function Reader({ index, target }: { index: number; target: { current: HTMLElement | null } }) {
		const { scrollLeft } = useScrollPosition({ scrollRef: target });
		seen[index].push(scrollLeft);
		return null;
	}
	let commits = 0;
	function Timeline() {
		const target = useRef<HTMLElement | null>(scroller);
		const [show] = useState(true);
		return show ? (
			<Profiler id="timeline" onRender={() => { commits++; }}>
				<Reader index={0} target={target} />
				<Reader index={1} target={target} />
				<Reader index={2} target={target} />
			</Profiler>
		) : null;
	}
	const { createRoot } = await import("react-dom/client");
	const root = createRoot(dom.document.body.appendChild(dom.document.createElement("div")) as never);
	await act(async () => { root.render(<Timeline />); });
	expect(listeners).toBe(1);
	expect(observers).toBe(1);

	commits = 0;
	await act(async () => {
		for (const left of [10, 20, 30]) {
			scroller.scrollLeft = left;
			scroller.dispatchEvent(new dom.Event("scroll") as unknown as Event);
		}
		await new Promise((resolve) => setTimeout(resolve, 5));
	});
	// A burst of scroll events in one frame: one read, one commit for all three readers.
	expect(commits).toBe(1);
	expect(seen.map((values) => values.at(-1))).toEqual([30, 30, 30]);
	await act(async () => { root.unmount(); });
});
