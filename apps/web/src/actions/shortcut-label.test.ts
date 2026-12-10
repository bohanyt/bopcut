import { afterEach, describe, expect, test } from "bun:test";
import { getDefaultShortcuts } from "./definitions";
import { formatShortcutKey, shortcutOf } from "./shortcut-label";
import type { TActionWithOptionalArgs } from "./types";

const original = Object.getOwnPropertyDescriptor(globalThis, "navigator");

function onPlatform(platform: string) {
	Object.defineProperty(globalThis, "navigator", { configurable: true, writable: true, value: { platform } });
}

afterEach(() => {
	if (original) Object.defineProperty(globalThis, "navigator", original);
	else Reflect.deleteProperty(globalThis, "navigator");
});

describe("shortcut labels (#1322)", () => {
	test("keys read as written on the keyboard, with every part joined by +", () => {
		onPlatform("Win32");
		expect(formatShortcutKey("ctrl+shift+z")).toBe("Ctrl+Shift+Z");
		expect(formatShortcutKey("alt+shift+g")).toBe("Alt+Shift+G");
		expect(formatShortcutKey("ctrl+d")).toBe("Ctrl+D");
		expect(formatShortcutKey("s")).toBe("S");
		expect(formatShortcutKey("shift+right")).toBe("Shift+→");
		expect(formatShortcutKey("space")).toBe("Space");
		expect(formatShortcutKey("backspace")).toBe("Backspace");
		expect(formatShortcutKey("escape")).toBe("Esc");
		expect(formatShortcutKey("shift+]")).toBe("Shift+]");
	});

	test("on an Apple device Ctrl is ⌘ and Alt is ⌥", () => {
		onPlatform("MacIntel");
		expect(formatShortcutKey("ctrl+shift+v")).toBe("⌘+Shift+V");
		expect(formatShortcutKey("alt+x")).toBe("⌥+X");
	});

	test("the key shown is the one set now, not the default", () => {
		onPlatform("Win32");
		const keybindings = new Map<string, TActionWithOptionalArgs>(getDefaultShortcuts());
		expect(shortcutOf({ keybindings, action: "split-selected" })).toBe("W");
		expect(shortcutOf({ keybindings, action: "duplicate-selected" })).toBe("Ctrl+D");

		// Split moved from W to X in Shortcuts.
		keybindings.delete("w");
		keybindings.set("x", "split-selected");
		expect(shortcutOf({ keybindings, action: "split-selected" })).toBe("X");

		// Its key removed: no key is shown.
		keybindings.delete("ctrl+d");
		expect(shortcutOf({ keybindings, action: "duplicate-selected" })).toBe("");
	});

	test("an action without a default key shows none", () => {
		onPlatform("Win32");
		const keybindings = new Map<string, TActionWithOptionalArgs>(getDefaultShortcuts());
		expect(shortcutOf({ keybindings, action: "toggle-ripple-editing" })).toBe("");
		expect(shortcutOf({ keybindings, action: "freeze-frame" })).toBe("");
	});
});
