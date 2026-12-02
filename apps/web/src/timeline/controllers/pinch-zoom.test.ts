import { afterEach, beforeEach, expect, test } from "bun:test";
import { Window } from "happy-dom";
import { listenForPinchZoom } from "./pinch-zoom";

let dom: Window;
let container: HTMLElement;
let zooms: number[];
let stop: () => void;

beforeEach(() => {
	dom = new Window();
	const document = dom.document as unknown as Document;
	container = document.body.appendChild(document.createElement("div"));
	zooms = [];
	stop = listenForPinchZoom({ container, zoomBy: (factor) => zooms.push(factor) });
});
afterEach(async () => {
	stop();
	await dom.close();
});

/** A touch event with fingers at these points (`target`: where each finger first touched). */
function touch({ type, points, target = container }: { type: string; points: { x: number; y?: number; target?: Element }[]; target?: Element }) {
	const event = new dom.Event(type, { bubbles: true, cancelable: true }) as unknown as TouchEvent;
	const touches = points.map(({ x, y = 0, target: start = target }) => ({ clientX: x, clientY: y, target: start }));
	Object.defineProperty(event, "touches", { value: touches });
	target.dispatchEvent(event);
	return event;
}
const frame = () => new Promise((resolve) => dom.requestAnimationFrame(resolve));

test("spreading two fingers zooms in, pinching them zooms out, and the page does not zoom", async () => {
	touch({ type: "touchstart", points: [{ x: 100 }, { x: 140 }] });
	const spread = touch({ type: "touchmove", points: [{ x: 80 }, { x: 160 }] });
	expect(spread.defaultPrevented).toBe(true);
	await frame();
	expect(zooms).toEqual([2]);
	touch({ type: "touchmove", points: [{ x: 100 }, { x: 140 }] });
	await frame();
	expect(zooms).toEqual([2, 0.5]);
});

test("the moves of one frame are applied as one zoom step", async () => {
	touch({ type: "touchstart", points: [{ x: 0 }, { x: 100 }] });
	touch({ type: "touchmove", points: [{ x: 0 }, { x: 150 }] });
	touch({ type: "touchmove", points: [{ x: 0 }, { x: 300 }] });
	await frame();
	expect(zooms).toEqual([3]);
});

test("one finger scrolls, and a third finger or a lifted one ends the pinch", async () => {
	touch({ type: "touchstart", points: [{ x: 100 }] });
	const scroll = touch({ type: "touchmove", points: [{ x: 50 }] });
	expect(scroll.defaultPrevented).toBe(false);
	touch({ type: "touchstart", points: [{ x: 100 }, { x: 200 }] });
	touch({ type: "touchstart", points: [{ x: 100 }, { x: 200 }, { x: 300 }] });
	touch({ type: "touchmove", points: [{ x: 0 }, { x: 400 }] });
	touch({ type: "touchstart", points: [{ x: 100 }, { x: 200 }] });
	touch({ type: "touchend", points: [{ x: 100 }] });
	touch({ type: "touchmove", points: [{ x: 0 }, { x: 400 }] });
	await frame();
	expect(zooms).toEqual([]);
});

test("a finger that started on a control handling its own touches keeps the gesture for it", async () => {
	const document = dom.document as unknown as Document;
	const clip = container.appendChild(document.createElement("div"));
	clip.style.touchAction = "none";
	const label = clip.appendChild(document.createElement("span"));
	touch({ type: "touchstart", points: [{ x: 100, target: label }, { x: 200 }], target: label });
	const move = touch({ type: "touchmove", points: [{ x: 100, target: label }, { x: 300 }], target: label });
	await frame();
	expect(zooms).toEqual([]);
	expect(move.defaultPrevented).toBe(false);
});
