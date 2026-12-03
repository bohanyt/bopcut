import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { Window } from "happy-dom";
import { listenForTimelineMouseDrag } from "./mouse-drag";

const dom = new Window();
const original = Object.getOwnPropertyDescriptor(globalThis, "document");
beforeAll(() => {
	Object.defineProperty(globalThis, "document", { configurable: true, writable: true, value: dom.document });
});
afterAll(async () => {
	await dom.close();
	if (original) Object.defineProperty(globalThis, "document", original);
	else Reflect.deleteProperty(globalThis, "document");
});

const setHidden = (hidden: boolean) => Object.defineProperty(dom.document, "hidden", { configurable: true, get: () => hidden });

describe("leaving the page during a timeline drag", () => {
	for (const pointerId of [undefined, 7]) {
		const kind = pointerId === undefined ? "a mouse drag" : "a touch drag";
		test(`cancels ${kind} when the page is put away or hidden, and not after the drag ended`, () => {
			let cancelled = 0;
			const listen = () => listenForTimelineMouseDrag({ onMove: () => {}, onRelease: () => {}, onCancel: () => { cancelled++; }, pointerId });

			let stop = listen();
			dom.dispatchEvent(new dom.Event("pagehide"));
			expect(cancelled).toBe(1);
			stop();

			stop = listen();
			setHidden(false);
			dom.document.dispatchEvent(new dom.Event("visibilitychange"));
			expect(cancelled).toBe(1);
			setHidden(true);
			dom.document.dispatchEvent(new dom.Event("visibilitychange"));
			expect(cancelled).toBe(2);
			stop();

			stop = listen();
			dom.dispatchEvent(new dom.Event("blur"));
			expect(cancelled).toBe(3);
			stop();

			// Once the drag has ended, leaving the page does nothing.
			dom.dispatchEvent(new dom.Event("pagehide"));
			dom.document.dispatchEvent(new dom.Event("visibilitychange"));
			dom.dispatchEvent(new dom.Event("blur"));
			expect(cancelled).toBe(3);
			setHidden(false);
		});
	}
});
