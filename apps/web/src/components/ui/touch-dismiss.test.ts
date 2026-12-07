import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { Window } from "happy-dom";
import { watchTouchDismiss } from "./touch-dismiss";

let dom: Window;
let doc: Document;
let stop: () => void;
/** What happened, in order: presses and clicks that reached the page, and the popover being asked to close. */
let log: string[];
let inside: boolean;
let panel: HTMLElement;
let under: HTMLElement;

beforeEach(() => {
	dom = new Window();
	doc = dom.document as unknown as Document;
	doc.body.innerHTML = `
		<button id="opener" aria-controls="panel">Open</button>
		<div id="panel"><button id="in-panel">In the panel</button></div>
		<button id="under">Under the finger</button>
		<div data-sonner-toaster><button id="toast">Retry</button></div>
		<div data-radix-popper-content-wrapper><button id="floating">In another list</button></div>`;
	panel = doc.getElementById("panel")!;
	under = doc.getElementById("under")!;
	log = [];
	inside = false;
	// The page's own handlers: a menu button opens on the press, most controls act on the click.
	for (const id of ["opener", "in-panel", "under", "toast", "floating"]) {
		doc.getElementById(id)!.addEventListener("pointerdown", () => log.push(`press ${id}`));
		doc.getElementById(id)!.addEventListener("click", () => log.push(`click ${id}`));
	}
	stop = watchTouchDismiss({
		doc,
		content: () => panel,
		startedInside: () => inside,
		keepsOpen: ({ target }) => target.id === "kept",
		close: () => log.push("close"),
	});
});
afterEach(async () => {
	stop();
	await dom.happyDOM.close();
});

/** Presses; returns whether the press was taken away from the browser (no mouse events, no focus move). */
const pressWith = (pointerType: string) => (target: Element) => {
	const event = new dom.PointerEvent("pointerdown", { bubbles: true, cancelable: true });
	Object.defineProperty(event, "pointerType", { value: pointerType });
	target.dispatchEvent(event as unknown as Event);
	return event.defaultPrevented;
};
const press = pressWith("touch");
const lift = (target: Element) => target.dispatchEvent(new dom.PointerEvent("pointerup", { bubbles: true }) as unknown as Event);
const click = (target: Element) => {
	const event = new dom.MouseEvent("click", { bubbles: true, cancelable: true });
	target.dispatchEvent(event as unknown as Event);
	return event.defaultPrevented;
};
const tapWith = (pointerType: string) => (target: Element) => {
	pressWith(pointerType)(target);
	lift(target);
	return click(target);
};
const tap = tapWith("touch");
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

describe("a touch outside an open popover", () => {
	test("a tap only closes the popover: the control under the finger hears neither the press nor the click", () => {
		expect(press(under)).toBe(true);
		lift(under);
		expect(log).toEqual([]);
		expect(click(under)).toBe(true);
		expect(log).toEqual(["close"]);
		// The next click is an ordinary one again.
		click(under);
		expect(log).toEqual(["close", "click under"]);
	});

	test("with a mouse or a pen it acts on what was pressed, as before", () => {
		expect(pressWith("mouse")(under)).toBe(false);
		tapWith("pen")(under);
		expect(log).toEqual(["press under", "press under", "click under"]);
	});

	test("a tap in the popover, or in something it opened elsewhere on the page, is left alone", () => {
		tap(doc.getElementById("in-panel")!);
		// A list the popover opened is elsewhere in the page: the popover says the press began inside.
		inside = true;
		tap(under);
		inside = false;
		// Whatever else floats on the page takes its own touches.
		tap(doc.getElementById("floating")!);
		expect(log).toEqual(["press in-panel", "click in-panel", "press under", "click under", "press floating", "click floating"]);
	});

	test("the popover's own button, a message's buttons, and what its owner keeps it open for act as usual", () => {
		tap(doc.getElementById("opener")!);
		tap(doc.getElementById("toast")!);
		under.id = "kept";
		tap(under);
		expect(log).toEqual(["press opener", "click opener", "press toast", "click toast", "press under", "click under"]);
	});

	test("a menu or dialog opened over the popover handles the tap itself", () => {
		doc.body.style.pointerEvents = "none";
		panel.style.pointerEvents = "none";
		tap(under);
		expect(log).toEqual(["press under", "click under"]);
	});

	test("inside a sheet or dialog that holds the page, a tap outside still only closes the popover", () => {
		doc.body.style.pointerEvents = "none";
		panel.style.pointerEvents = "auto";
		tap(under);
		expect(log).toEqual(["close"]);
	});

	test("a finger that goes on to scroll closes nothing, and the next click is not swallowed", async () => {
		press(under);
		under.dispatchEvent(new dom.PointerEvent("pointercancel", { bubbles: true }) as unknown as Event);
		await wait(450);
		expect(click(under)).toBe(false);
		expect(log).toEqual(["click under"]);
	});

	test("a hold or a drag gives no click: the popover closes once the finger is up, once", async () => {
		press(under);
		await wait(450);
		// Still down: nothing yet.
		expect(log).toEqual([]);
		lift(under);
		await wait(450);
		expect(log).toEqual(["close"]);
		// A click after that is an ordinary one.
		expect(click(under)).toBe(false);
		expect(log).toEqual(["close", "click under"]);
	});

	test("a tap closes the popover once, not again when the wait for its click runs out", async () => {
		tap(under);
		await wait(450);
		expect(log).toEqual(["close"]);
	});

	test("a second touch starts afresh: the first one's wait is dropped", async () => {
		press(under);
		lift(under);
		press(under);
		await wait(450);
		expect(log).toEqual([]);
		lift(under);
		expect(click(under)).toBe(true);
		expect(log).toEqual(["close"]);
	});

	test("a tap under way when the watching stops is still finished", () => {
		press(under);
		stop();
		lift(under);
		expect(click(under)).toBe(true);
		expect(log).toEqual(["close"]);
		// With the popover gone, later taps are ordinary.
		tap(under);
		expect(log).toEqual(["close", "press under", "click under"]);
	});
});
