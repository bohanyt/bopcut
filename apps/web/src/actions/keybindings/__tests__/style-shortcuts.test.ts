import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { getDefaultShortcuts, isActionWithOptionalArgs } from "@/actions";
import { isShortcutKey } from "@/actions/keybinding";
import { keybindingsPersistOptions, useKeybindingsStore } from "@/actions/keybindings-store";
import { EDITOR_STYLES } from "@/editor/editor-style";
import { serializeOverrides } from "../overrides";
import { STYLE_SHORTCUTS, styleDefaultShortcuts } from "../style-shortcuts";

// Keys the browser keeps or uses for its own menus: a page cannot have them, or should not take them.
const BROWSER_KEYS = [
	"ctrl+t", "ctrl+w", "ctrl+n", "ctrl+tab", "ctrl+shift+t", "ctrl+shift+w", "ctrl+shift+n", "ctrl+shift+tab",
	"ctrl+r", "ctrl+l", "ctrl+shift+i", "ctrl+shift+j", "alt+d", "alt+e", "alt+f",
	// Chrome's tab search.
	"ctrl+shift+a",
];

describe("each editor style's keys", () => {
	test("bopcut's own style has bopcut's keys", () => {
		expect(styleDefaultShortcuts("bopcut")).toEqual(getDefaultShortcuts());
	});

	for (const style of EDITOR_STYLES) {
		test(`${style}: keys bopcut reads, known actions, each key once, none the browser keeps`, () => {
			const seen = new Set<string>();
			for (const [action, keys] of STYLE_SHORTCUTS[style]) {
				expect(isActionWithOptionalArgs(action)).toBe(true);
				for (const key of keys) {
					expect(isShortcutKey(key)).toBe(true);
					expect(seen.has(key)).toBe(false);
					seen.add(key);
				}
			}
			for (const key of styleDefaultShortcuts(style).keys()) expect(BROWSER_KEYS).not.toContain(key);
		});

		test(`${style}: every tool with a key in bopcut still has one`, () => {
			const actions = new Set(styleDefaultShortcuts(style).values());
			for (const action of new Set(getDefaultShortcuts().values())) expect([style, action, actions.has(action)]).toEqual([style, action, true]);
		});
	}

	test("a listed tool has only the style's keys, and takes them from other tools", () => {
		const premiere = styleDefaultShortcuts("premiere");
		expect(premiere.get("ctrl+k")).toBe("split-selected");
		expect(premiere.get("ctrl+shift+k")).toBe("split");
		// S snaps in Premiere, so bopcut's split on S and snapping on N give way.
		expect(premiere.get("s")).toBe("toggle-snapping");
		// N, Y and U are its Rolling Edit, Slip and Slide tools: the keyframe lanes on U move to Shift+U.
		expect([premiere.get("n"), premiere.get("y"), premiere.get("u"), premiere.get("v")]).toEqual(["roll-tool", "slip-tool", "slide-tool", "pointer-tool"]);
		expect(premiere.get("shift+u")).toBe("toggle-keyframe-lanes");
		expect(premiere.has("shift+n")).toBe(false);
		// Q and W ripple trim, Alt+Q and Ctrl+Alt+W trim without ripple, Shift+Delete is Ripple Delete.
		expect(premiere.get("q")).toBe("ripple-trim-left");
		expect(premiere.get("w")).toBe("ripple-trim-right");
		expect(premiere.get("alt+q")).toBe("split-left");
		expect(premiere.get("ctrl+alt+w")).toBe("split-right");
		expect(premiere.get("shift+delete")).toBe("ripple-delete-selected");
		expect(premiere.get("alt+backspace")).toBe("ripple-delete-selected");
		expect(premiere.has("shift+backspace")).toBe(false);
		expect(premiere.get("'")).toBe("cut-marked-range");
		expect(premiere.get("shift+d")).toBe("add-transition");
		expect(premiere.has("t")).toBe(false);
		// bopcut's own style has no keys for the tools that always ripple.
		const bopcut = new Set(styleDefaultShortcuts("bopcut").values());
		for (const action of ["ripple-trim-left", "ripple-trim-right", "ripple-delete-selected"] as const) expect(bopcut.has(action)).toBe(false);
		// Tools the style does not list keep bopcut's keys.
		expect(premiere.get("i")).toBe("mark-in");
		expect(premiere.get("space")).toBe("toggle-play");

		// The other styles take no key from snapping or the keyframe lanes for them.
		for (const style of ["bopcut", "after-effects", "filmora"] as const) {
			const keys = styleDefaultShortcuts(style);
			expect(["n", "u", "shift+n", "y", "shift+u", "v"].map((key) => keys.get(key as never))).toEqual(["toggle-snapping", "toggle-keyframe-lanes", "roll-tool", "slip-tool", "slide-tool", "pointer-tool"]);
		}

		// DaVinci Resolve on Windows: Delete closes the gap, Backspace leaves it.
		const resolve = styleDefaultShortcuts("resolve");
		expect([resolve.get("delete"), resolve.get("backspace")]).toEqual(["ripple-delete-selected", "delete-selected"]);
		expect([resolve.get("ctrl+b"), resolve.get("a"), resolve.get("n"), resolve.get("ctrl+shift+z")]).toEqual(["split-selected", "pointer-tool", "toggle-snapping", "redo"]);

		const capcut = styleDefaultShortcuts("capcut");
		expect(capcut.get("ctrl+b")).toBe("split-selected");
		expect(capcut.get("q")).toBe("split-left");
		expect(capcut.get("w")).toBe("split-right");
		expect(capcut.has("e")).toBe(false);
		// Select mode is A, V switches a clip off, P is the main track's magnet; S is no tool of the timeline.
		expect(["a", "v", "p", "n", "u", "ctrl+shift+b", "ctrl+="].map((key) => capcut.get(key as never))).toEqual([
			"pointer-tool", "toggle-elements-visibility-selected", "toggle-ripple-editing", "toggle-snapping", "toggle-keyframe-lanes", "split", "timeline-zoom-in",
		]);
		expect(capcut.has("s")).toBe(false);
	});
});

describe("the shortcuts store in an editor style", () => {
	const store = () => useKeybindingsStore.getState();
	beforeEach(() => {
		store().setEditorStyle("bopcut");
		store().resetToDefaults();
	});
	afterEach(() => {
		store().setEditorStyle("bopcut");
		store().resetToDefaults();
	});

	test("uses the style's keys, with the person's own keys on top", () => {
		store().updateKeybinding({ key: "y", action: "toggle-bookmark" });
		store().removeKeybinding("e");
		store().setEditorStyle("premiere");

		expect(store().editorStyle).toBe("premiere");
		expect(store().keybindings.get("ctrl+k")).toBe("split-selected");
		expect(store().keybindings.get("m")).toBe("toggle-bookmark");
		expect(store().keybindings.get("y")).toBe("toggle-bookmark");
		expect(store().isCustomized).toBe(true);
		expect(serializeOverrides(store().overrides)).toEqual({ custom: { y: "toggle-bookmark" }, removed: { e: "split-right" } });

		store().setEditorStyle("bopcut");
		expect(store().keybindings.get("y")).toBe("toggle-bookmark");
		expect(store().keybindings.has("e")).toBe(false);
		expect(store().keybindings.has("ctrl+k")).toBe(false);
	});

	test("a default key the person took off in one style is back in a style that gives it another tool", () => {
		store().removeKeybinding("s");
		expect(store().keybindings.has("s")).toBe(false);
		store().setEditorStyle("premiere");
		expect(store().keybindings.get("s")).toBe("toggle-snapping");
	});

	test("changes are made against the style in use, and Reset gives the style's keys", () => {
		store().setEditorStyle("capcut");
		expect(store().isCustomized).toBe(false);
		store().removeKeybinding("ctrl+b");
		expect(serializeOverrides(store().overrides)).toEqual({ custom: {}, removed: { "ctrl+b": "split-selected" } });
		store().updateKeybinding({ key: "ctrl+b", action: "split-selected" });
		expect(store().isCustomized).toBe(false);

		store().removeKeybinding("w");
		store().resetToDefaults();
		expect(store().keybindings).toEqual(styleDefaultShortcuts("capcut"));
	});

	test("changes made in one style stay when the person edits in another", () => {
		// A bopcut key taken off, and an own key that Premiere gives the same tool.
		store().removeKeybinding("e");
		store().updateKeybinding({ key: "alt+backspace", action: "ripple-delete-selected" });
		store().setEditorStyle("premiere");
		store().removeKeybinding("ctrl+k");
		store().updateKeybinding({ key: "y", action: "undo" });
		store().setEditorStyle("capcut");
		store().updateKeybinding({ key: "u", action: "redo" });

		store().setEditorStyle("bopcut");
		expect(store().keybindings.has("e")).toBe(false);
		expect(store().keybindings.get("alt+backspace")).toBe("ripple-delete-selected");
		expect(store().keybindings.get("y")).toBe("undo");
		expect(store().keybindings.get("u")).toBe("redo");
		store().setEditorStyle("premiere");
		expect(store().keybindings.has("ctrl+k")).toBe(false);
		expect(serializeOverrides(store().overrides)).toEqual({
			custom: { "alt+backspace": "ripple-delete-selected", y: "undo", u: "redo" },
			removed: { e: "split-right", "ctrl+k": "split-selected" },
		});
	});

	test("a key the person took off in this style is off, and its own key in another style is gone", () => {
		store().updateKeybinding({ key: "m", action: "toggle-bookmark" });
		store().setEditorStyle("premiere");
		store().removeKeybinding("m");
		store().setEditorStyle("bopcut");
		expect(store().keybindings.has("m")).toBe(false);
		expect(serializeOverrides(store().overrides)).toEqual({ custom: {}, removed: { m: "toggle-bookmark" } });
	});

	test("saved changes load over the style in use", () => {
		store().setEditorStyle("premiere");
		const loaded = keybindingsPersistOptions.merge?.({ custom: { y: "undo" }, removed: { s: "toggle-snapping" } }, store()) as ReturnType<typeof store>;
		expect(loaded.keybindings.get("ctrl+k")).toBe("split-selected");
		expect(loaded.keybindings.get("y")).toBe("undo");
		expect(loaded.keybindings.has("s")).toBe(false);
	});

	test("choosing the style in use again changes nothing", () => {
		const before = store();
		store().setEditorStyle("bopcut");
		expect(store()).toBe(before);
	});
});
