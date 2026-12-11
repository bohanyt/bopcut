import { expect, test } from "bun:test";
import { startEdgeAutoScroll } from "./edge-auto-scroll";

/** Animation frames run one at a time by the test. */
function frames() {
	const queue = new Map<number, FrameRequestCallback>();
	let last = 0;
	return {
		request: (callback: FrameRequestCallback) => {
			queue.set(++last, callback);
			return last;
		},
		cancel: (id: number) => {
			queue.delete(id);
		},
		run() {
			const [id, callback] = [...queue][0];
			queue.delete(id);
			callback(0);
		},
		pending: () => queue.size,
	};
}

/** A scrolling row 1000 px wide, 200 px from the window's left. */
const row = () => ({ scrollLeft: 0, clientWidth: 1000, scrollWidth: 1000, getBoundingClientRect: () => ({ left: 200 }) });

test("edge scrolling waits for a pointer, scrolls both rows near an edge up to the content's end, and stops when ended (#1419)", () => {
	const saved = { request: globalThis.requestAnimationFrame, cancel: globalThis.cancelAnimationFrame };
	const clock = frames();
	globalThis.requestAnimationFrame = clock.request as typeof requestAnimationFrame;
	globalThis.cancelAnimationFrame = clock.cancel as typeof cancelAnimationFrame;
	try {
		const ruler = row();
		const tracks = row();
		let pointer: number | null = null;
		let contentWidth = 1010;
		const stop = startEdgeAutoScroll({
			getMouseClientX: () => pointer,
			getRulerViewport: () => ruler as unknown as HTMLDivElement,
			getTracksViewport: () => tracks as unknown as HTMLDivElement,
			getContentWidth: () => contentWidth,
		});
		// No pointer yet (a trim between press and first move): nothing scrolls.
		clock.run();
		expect([ruler.scrollLeft, tracks.scrollLeft]).toEqual([0, 0]);
		// At the right edge: full speed, but not past the content's end.
		pointer = 200 + 1000;
		clock.run();
		expect([ruler.scrollLeft, tracks.scrollLeft]).toEqual([10, 10]);
		// The content grew (a trim lengthening the last clip): it goes on.
		contentWidth = 2000;
		clock.run();
		expect([ruler.scrollLeft, tracks.scrollLeft]).toEqual([25, 25]);
		// In the middle, or with no pointer, it stays; at the left edge it goes back.
		pointer = 200 + 500;
		clock.run();
		expect(ruler.scrollLeft).toBe(25);
		pointer = null;
		clock.run();
		expect(ruler.scrollLeft).toBe(25);
		pointer = 200;
		clock.run();
		expect([ruler.scrollLeft, tracks.scrollLeft]).toEqual([10, 10]);
		stop();
		expect(clock.pending()).toBe(0);
	} finally {
		globalThis.requestAnimationFrame = saved.request;
		globalThis.cancelAnimationFrame = saved.cancel;
	}
});
