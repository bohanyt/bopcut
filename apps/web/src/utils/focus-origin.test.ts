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
