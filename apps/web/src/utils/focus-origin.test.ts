import { afterAll, expect, spyOn, test } from "bun:test";
import { Window } from "happy-dom";
import { followFocusOrigin, isKeyForFocusedControl } from "./browser";

const dom = new Window();
afterAll(async () => { await dom.close(); });

test("focus handed back after Escape closes a menu is not keyboard focus: Space then stays the editor's", () => {
	const doc = dom.document as unknown as Document;
	followFocusOrigin(doc);
	const button = doc.body.appendChild(doc.createElement("button"));
	const inside = doc.body.appendChild(doc.createElement("button"));
	const key = (name: string) => doc.dispatchEvent(new dom.KeyboardEvent("keydown", { key: name, bubbles: true }) as unknown as Event);
	// Reached with Tab: Space presses it.
	key("Tab");
	button.focus();
	expect(isKeyForFocusedControl({ element: button, key: "space" })).toBe(true);
	// A menu opens from it; Escape closes it and focus goes back to the button.
	inside.focus();
	key("Escape");
	button.focus();
	expect(isKeyForFocusedControl({ element: button, key: "space" })).toBe(false);
	// A keyboard user still opens it with Enter.
	expect(isKeyForFocusedControl({ element: button, key: "enter" })).toBe(true);
	// Reached again with Tab, Space is the button's again.
	inside.focus();
	key("Tab");
	button.focus();
	expect(isKeyForFocusedControl({ element: button, key: "space" })).toBe(true);
});

test("after Escape only Space changes: a clicked button handed back still opens with Enter, as before", () => {
	const doc = dom.document as unknown as Document;
	followFocusOrigin(doc);
	const button = doc.body.appendChild(doc.createElement("button"));
	const inside = doc.body.appendChild(doc.createElement("button"));
	doc.dispatchEvent(new dom.PointerEvent("pointerdown", { bubbles: true }) as unknown as Event);
	button.focus();
	inside.focus();
	doc.dispatchEvent(new dom.KeyboardEvent("keydown", { key: "Escape", bubbles: true }) as unknown as Event);
	button.focus();
	expect(isKeyForFocusedControl({ element: button, key: "space" })).toBe(false);
	expect(isKeyForFocusedControl({ element: button, key: "enter" })).toBe(true);
	// Only the first focus after Escape is the handed-back one: the next, moved by code, is not.
	inside.focus();
	expect(isKeyForFocusedControl({ element: inside, key: "space" })).toBe(true);
});

test("in a toolbar, Left, Right, Home and End move between its buttons instead of the playhead", () => {
	const doc = dom.document as unknown as Document;
	followFocusOrigin(doc);
	const toolbar = doc.body.appendChild(doc.createElement("div"));
	toolbar.setAttribute("role", "toolbar");
	const tool = toolbar.appendChild(doc.createElement("button"));
	const plain = doc.body.appendChild(doc.createElement("button"));
	doc.dispatchEvent(new dom.KeyboardEvent("keydown", { key: "Tab", bubbles: true }) as unknown as Event);
	tool.focus();
	for (const key of ["left", "right", "home", "end", "space", "enter"]) expect(isKeyForFocusedControl({ element: tool, key })).toBe(true);
	// Up and Down stay the editor's, as on any button.
	expect(isKeyForFocusedControl({ element: tool, key: "up" })).toBe(false);
	doc.dispatchEvent(new dom.KeyboardEvent("keydown", { key: "Tab", bubbles: true }) as unknown as Event);
	plain.focus();
	expect(isKeyForFocusedControl({ element: plain, key: "left" })).toBe(false);
});

test("a focus long after an Escape that moved none is not taken for a handed-back one", () => {
	const doc = dom.document as unknown as Document;
	followFocusOrigin(doc);
	const button = doc.body.appendChild(doc.createElement("button"));
	let now = 10_000;
	const clock = spyOn(performance, "now").mockImplementation(() => now);
	try {
		doc.dispatchEvent(new dom.KeyboardEvent("keydown", { key: "Escape", bubbles: true }) as unknown as Event);
		now += 1500;
		button.focus();
		expect(isKeyForFocusedControl({ element: button, key: "space" })).toBe(true);
	} finally {
		clock.mockRestore();
	}
});

test("a button that the arrows move keeps them after Tab, and leaves them to the editor after a click", () => {
	const doc = dom.document as unknown as Document;
	followFocusOrigin(doc);
	const grip = doc.body.appendChild(doc.createElement("button"));
	grip.setAttribute("data-control-keys", "arrows");
	doc.dispatchEvent(new dom.KeyboardEvent("keydown", { key: "Tab", bubbles: true }) as unknown as Event);
	grip.focus();
	for (const key of ["left", "right", "up", "down", "space"]) expect(isKeyForFocusedControl({ element: grip, key })).toBe(true);
	for (const key of ["shift+left", "home", "s"]) expect(isKeyForFocusedControl({ element: grip, key })).toBe(false);
	doc.dispatchEvent(new dom.PointerEvent("pointerdown", { bubbles: true }) as unknown as Event);
	expect(isKeyForFocusedControl({ element: grip, key: "left" })).toBe(false);
});
