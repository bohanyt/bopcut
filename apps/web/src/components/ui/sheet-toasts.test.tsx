import { afterEach, beforeEach, expect, test } from "bun:test";
import { Window } from "happy-dom";

let dom: Window;
let restoreGlobals: () => void;

beforeEach(() => {
	dom = new Window();
	const globals = { window: dom, document: dom.document, Element: dom.Element };
	const originals = Object.keys(globals).map(
		(key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)] as const,
	);
	restoreGlobals = () => {
		for (const [key, descriptor] of originals) {
			if (descriptor) Object.defineProperty(globalThis, key, descriptor);
			else Reflect.deleteProperty(globalThis, key);
		}
	};
	for (const [key, value] of Object.entries(globals)) {
		Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
	}
});

afterEach(async () => {
	await dom.close();
	restoreGlobals();
});

test("a tap on a toast is not a tap outside an open sheet; a tap elsewhere still is", async () => {
	const { keepOpenForToasts } = await import("@/components/ui/sheet");
	// A toaster as sonner renders it, outside the sheet.
	const toaster = document.body.appendChild(document.createElement("section"));
	toaster.setAttribute("data-sonner-toaster", "");
	const close = toaster.appendChild(document.createElement("button"));
	const elsewhere = document.body.appendChild(document.createElement("div"));
	const passedOn: (EventTarget | null)[] = [];
	const handle = keepOpenForToasts<{ target: EventTarget | null; preventDefault(): void }>((event) => passedOn.push(event.target));
	const tap = (target: EventTarget) => {
		let prevented = false;
		handle({ target, preventDefault: () => { prevented = true; } });
		return prevented;
	};
	expect(tap(close)).toBe(true);
	expect(tap(elsewhere)).toBe(false);
	// The sheet's own handler still hears both.
	expect(passedOn).toEqual([close, elsewhere]);
});
