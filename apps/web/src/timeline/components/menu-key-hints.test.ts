import { afterEach, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { getDefaultShortcuts } from "@/actions/definitions";
import { shortcutOf } from "@/actions/shortcut-label";
import type { TActionWithOptionalArgs } from "@/actions/types";

const original = Object.getOwnPropertyDescriptor(globalThis, "navigator");
afterEach(() => {
	if (original) Object.defineProperty(globalThis, "navigator", original);
	else Reflect.deleteProperty(globalThis, "navigator");
});

const source = (file: string) => readFileSync(new URL(file, import.meta.url), "utf8").replace(/\r\n/g, "\n");
/** The JSX of the menu item whose label is `label`, from its opening tag. */
function item(text: string, label: string): string {
	const end = text.indexOf(`t("${label}")`);
	return text.slice(text.lastIndexOf("<ContextMenuItem", end), end);
}

test("the ruler and track menus show the keys of their commands, as the clip menu does (#1467)", () => {
	const ruler = source("./timeline-ruler.tsx");
	const keys: [string, string, string][] = [
		["timeline.markInHere", "markInKey", "mark-in"],
		["timeline.markOutHere", "markOutKey", "mark-out"],
		["timeline.cutMarkedRange", "cutRangeKey", "cut-marked-range"],
		["timeline.clearRangeMarks", "clearMarksKey", "clear-range-marks"],
	];
	for (const [label, hint, action] of keys) {
		expect(item(ruler, label)).toContain(`textRight={${hint}}`);
		expect(ruler).toContain(`const ${hint} = useActionShortcut("${action}");`);
	}
	const tracks = source("./index.tsx");
	expect(item(tracks, "timeline.pasteElements")).toContain("textRight={pasteKey}");
	expect(tracks).toContain('const pasteKey = useActionShortcut("paste-copied");');

	// Each has a default key, so the hint is there before any is set in Shortcuts.
	Object.defineProperty(globalThis, "navigator", { configurable: true, writable: true, value: { platform: "Win32" } });
	const keybindings = new Map<string, TActionWithOptionalArgs>(getDefaultShortcuts());
	expect(Object.fromEntries([...keys.map(([, , action]) => action), "paste-copied"].map((action) =>
		[action, shortcutOf({ keybindings, action: action as TActionWithOptionalArgs })]))).toEqual({
		"mark-in": "I", "mark-out": "O", "cut-marked-range": "Shift+Delete", "clear-range-marks": "Alt+X", "paste-copied": "Ctrl+V",
	});
});
