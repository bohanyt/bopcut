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
function item({ text, label }: { text: string; label: string }): string {
	const end = text.indexOf(`t("${label}")`);
	return text.slice(text.lastIndexOf("<ContextMenuItem", end), end);
}

test("the ruler and track menus show the keys of the commands that do the same, as the clip menu does (#1467)", () => {
	const ruler = source("./timeline-ruler.tsx");
	const keys: [string, string, TActionWithOptionalArgs][] = [
		["timeline.cutMarkedRange", "cutRangeKey", "cut-marked-range"],
		["timeline.clearRangeMarks", "clearMarksKey", "clear-range-marks"],
	];
	for (const [label, hint, action] of keys) {
		expect(item({ text: ruler, label })).toContain(`textRight={${hint}}`);
		expect(ruler).toContain(`const ${hint} = useActionShortcut("${action}");`);
	}
	// Mark In and Out here mark where the menu opened; their keys mark at the playhead, so they show none.
	for (const label of ["timeline.markInHere", "timeline.markOutHere"]) expect(item({ text: ruler, label })).not.toContain("textRight");
	const tracks = source("./index.tsx");
	expect(item({ text: tracks, label: "timeline.pasteElements" })).toContain("textRight={pasteKey}");
	expect(tracks).toContain('const pasteKey = useActionShortcut("paste-copied");');

	// Each has a default key, so the hint is there before any is set in Shortcuts.
	Object.defineProperty(globalThis, "navigator", { configurable: true, writable: true, value: { platform: "Win32" } });
	const keybindings = new Map<string, TActionWithOptionalArgs>(getDefaultShortcuts());
	const actions: TActionWithOptionalArgs[] = [...keys.map(([, , action]) => action), "paste-copied"];
	expect(Object.fromEntries(actions.map((action) => [action, shortcutOf({ keybindings, action })]))).toEqual({
		"cut-marked-range": "Shift+Delete", "clear-range-marks": "Alt+X", "paste-copied": "Ctrl+V",
	});
});
