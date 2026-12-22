import { afterEach, beforeEach, describe, expect, mock, test } from "bun:test";
import { getDefaultShortcuts, type TActionWithOptionalArgs } from "@/actions";
import type { ShortcutKey } from "@/actions/keybinding";
import { keybindingsPersistOptions, useKeybindingsStore } from "@/actions/keybindings-store";
import { CURRENT_VERSION, runMigrations } from "../migrations";
import { V18_DEFAULTS } from "../migrations/v18-defaults";
import { v18ToV19 } from "../migrations/v18-to-v19";
import { applyOverrides, decodeKeybindingOverrides, overridesBetween, serializeOverrides } from "../overrides";
import { decodePersistedKeybindingsState } from "../persistence";

type Bindings = Map<ShortcutKey, TActionWithOptionalArgs>;
const bindings = (entries: Record<string, string>) => new Map(Object.entries(entries)) as Bindings;

/** Default keys added since version 18: a saved set gets them where the key is free, with no migration. */
const ADDED_AFTER_18: [ShortcutKey, TActionWithOptionalArgs][] = [["ctrl+g", "group-selected"], ["ctrl+shift+g", "ungroup-selected"],
	["shift+n", "roll-tool"], ["y", "slip-tool"], ["shift+u", "slide-tool"], ["v", "pointer-tool"],
	["1", "scene3d-move"], ["2", "scene3d-turn"], ["3", "scene3d-scale"], ["f", "scene3d-frame"], ["shift+f", "scene3d-free-view"],
	["down", "next-cut"], ["up", "previous-cut"], ["shift+m", "next-marker"], ["ctrl+shift+m", "previous-marker"],
	["alt+right", "nudge-right"], ["alt+left", "nudge-left"], ["alt+shift+right", "nudge-right-more"], ["alt+shift+left", "nudge-left-more"],
	["m", "toggle-bookmark"], ["=", "timeline-zoom-in"], ["-", "timeline-zoom-out"], ["shift+z", "timeline-zoom-fit"], ["t", "add-transition"]];
const withAddedAfter18 = (keybindings: ReadonlyMap<ShortcutKey, TActionWithOptionalArgs> | undefined) =>
	keybindings && new Map([...keybindings, ...ADDED_AFTER_18.filter(([key]) => !keybindings.has(key))]);

test("the defaults are version 18's and the keys added since", () => {
	expect(Object.fromEntries(getDefaultShortcuts())).toEqual({ ...(V18_DEFAULTS as Record<string, TActionWithOptionalArgs>), ...Object.fromEntries(ADDED_AFTER_18) });
});

function quietly<T>(run: () => T): { result: T; warnings: number } {
	const warn = console.warn;
	const spy = mock(() => {});
	console.warn = spy;
	try {
		return { result: run(), warnings: spy.mock.calls.length };
	} finally {
		console.warn = warn;
	}
}

describe("shortcut changes over the defaults", () => {
	const defaults = bindings({ s: "split", m: "toggle-bookmark", n: "toggle-snapping" });

	test("a changed set is the defaults with its changes", () => {
		const changed = bindings({ s: "split", y: "toggle-bookmark", n: "undo" });
		const overrides = overridesBetween(defaults, changed);
		expect(Object.fromEntries(overrides.custom)).toEqual({ y: "toggle-bookmark", n: "undo" });
		expect(Object.fromEntries(overrides.removed)).toEqual({ m: "toggle-bookmark" });
		expect(applyOverrides(defaults, overrides)).toEqual(changed);
	});

	test("new defaults reach the person, under their own keys", () => {
		const overrides = overridesBetween(defaults, bindings({ s: "split", y: "toggle-bookmark", n: "toggle-snapping", u: "undo" }));
		// Later defaults: U and Y get actions, M is given to another action.
		const later = bindings({ ...Object.fromEntries(defaults), u: "toggle-keyframe-lanes", y: "redo", m: "mark-in" });
		expect(Object.fromEntries(applyOverrides(later, overrides))).toEqual({
			s: "split",
			n: "toggle-snapping",
			// The person's keys stay theirs.
			y: "toggle-bookmark",
			u: "undo",
			// They took M off the bookmark, not off what M does now.
			m: "mark-in",
		});
	});

	test("only the changes are saved, and they read back the same", () => {
		const overrides = overridesBetween(defaults, bindings({ s: "split", y: "toggle-bookmark", n: "toggle-snapping" }));
		const saved = JSON.parse(JSON.stringify(serializeOverrides(overrides)));
		expect(saved).toEqual({ custom: { y: "toggle-bookmark" }, removed: { m: "toggle-bookmark" } });
		expect(decodeKeybindingOverrides({ state: saved })).toEqual(overrides);
	});

	test("saved entries with an unknown key or action are dropped with a warning", () => {
		const warn = console.warn;
		const spy = mock(() => {});
		console.warn = spy;
		try {
			const decoded = decodeKeybindingOverrides({ state: { custom: { y: "split", "hyper+q": "split", u: "fly" }, removed: { m: 3 } } });
			expect(Object.fromEntries(decoded?.custom ?? [])).toEqual({ y: "split" });
			expect(decoded?.removed.size).toBe(0);
			expect(spy).toHaveBeenCalledTimes(1);
		} finally {
			console.warn = warn;
		}
		expect(decodeKeybindingOverrides({ state: { keybindings: {}, isCustomized: true } })).toBeNull();
	});
});

describe("version 19", () => {
	test("is the current version", () => {
		expect(CURRENT_VERSION).toBe(19);
	});

	test("a set never customized keeps no changes", () => {
		expect(v18ToV19({ state: { keybindings: { ...V18_DEFAULTS, q: "undo" }, isCustomized: false } })).toEqual({ custom: {}, removed: {} });
	});

	test("a customized set keeps what it changed from version 18's defaults", () => {
		const { n: _snapping, ...rest } = V18_DEFAULTS as Record<string, string>;
		const migrated = v18ToV19({ state: { keybindings: { ...rest, y: "toggle-bookmark", u: "undo" }, isCustomized: true } });
		expect(migrated).toEqual({ custom: { y: "toggle-bookmark", u: "undo" }, removed: { n: "toggle-snapping" } });
	});

	test("an older custom esc key is still Esc", () => {
		const { escape: _esc, ...rest } = V18_DEFAULTS as Record<string, string>;
		const migrated = v18ToV19({ state: { keybindings: { ...rest, esc: "undo" }, isCustomized: true } });
		expect(migrated).toEqual({ custom: { escape: "undo" }, removed: {} });
	});

	test("a customized set with nothing usable keeps the defaults, as version 18 did", () => {
		const v18 = { keybindings: { "hyper+q": "split", y: "fly" }, isCustomized: true };
		const { result, warnings } = quietly(() => v18ToV19({ state: v18 }));
		expect(result).toEqual({ custom: {}, removed: {} });
		expect(warnings).toBe(1);
		expect(quietly(() => decodePersistedKeybindingsState({ state: v18 })).result).toBeNull();
	});

	test("an unknown action on a default key leaves that key off, as version 18 did", () => {
		const v18 = { keybindings: { ...V18_DEFAULTS, n: "fly", y: "toggle-bookmark" }, isCustomized: true };
		const before = quietly(() => decodePersistedKeybindingsState({ state: v18 })).result;
		const { result: migrated, warnings } = quietly(() => v18ToV19({ state: v18 }));
		expect(migrated).toEqual({ custom: { y: "toggle-bookmark" }, removed: { n: "toggle-snapping" } });
		expect(warnings).toBe(1);
		const after = decodePersistedKeybindingsState({ state: migrated });
		expect(after?.keybindings.has("n")).toBe(false);
		expect(after?.keybindings).toEqual(withAddedAfter18(before?.keybindings));
	});

	test("a saved set from before version 19 reads back as the same shortcuts", () => {
		const v18 = { keybindings: { ...V18_DEFAULTS, y: "toggle-bookmark", "shift+r": undefined }, isCustomized: true };
		const before = decodePersistedKeybindingsState({ state: v18 });
		const after = decodePersistedKeybindingsState({ state: runMigrations({ state: v18, fromVersion: 18 }) });
		expect(after?.keybindings).toEqual(withAddedAfter18(before?.keybindings));
		expect(after?.isCustomized).toBe(true);
	});
});

describe("the shortcuts store", () => {
	beforeEach(() => useKeybindingsStore.getState().resetToDefaults());
	afterEach(() => useKeybindingsStore.getState().resetToDefaults());

	test("saves and loads through its storage settings", () => {
		const options = keybindingsPersistOptions;
		const current = useKeybindingsStore.getState();
		const load = (saved: unknown, version: number) => {
			const migrated = options.migrate?.(saved, version);
			return options.merge?.(migrated, current) as typeof current;
		};

		const { n: _snapping, ...rest } = V18_DEFAULTS as Record<string, string>;
		const fromV18 = load({ keybindings: { ...rest, y: "toggle-snapping" }, isCustomized: true }, 18);
		expect(fromV18.keybindings.get("y")).toBe("toggle-snapping");
		expect(fromV18.keybindings.has("n")).toBe(false);
		expect(fromV18.isCustomized).toBe(true);
		expect(options.partialize?.(fromV18)).toEqual({ custom: { y: "toggle-snapping" }, removed: { n: "toggle-snapping" } });

		const fromV19 = load({ custom: { y: "undo" }, removed: {} }, 19);
		expect(fromV19.keybindings.get("y")).toBe("undo");
		expect(fromV19.keybindings.get("n")).toBe("toggle-snapping");

		const { result: fromGarbage, warnings } = quietly(() => load({ nope: true }, 19));
		expect(fromGarbage).toBe(current);
		expect(warnings).toBe(1);
		expect(options.merge?.(undefined, current)).toBe(current);
	});

	test("an imported esc key is Esc", () => {
		const { escape: _esc, ...rest } = Object.fromEntries(getDefaultShortcuts());
		useKeybindingsStore.getState().importKeybindings({ ...rest, esc: "undo" } as never);
		const { keybindings, overrides } = useKeybindingsStore.getState();
		expect(keybindings.get("escape")).toBe("undo");
		expect(keybindings.has("esc" as ShortcutKey)).toBe(false);
		expect(serializeOverrides(overrides)).toEqual({ custom: { escape: "undo" }, removed: {} });
	});

	test("saves only the person's changes, and the shortcuts in use are the defaults with them", () => {
		const store = useKeybindingsStore.getState();
		store.removeKeybinding("n");
		store.updateKeybinding({ key: "y", action: "toggle-bookmark" });
		const state = useKeybindingsStore.getState();
		expect(state.isCustomized).toBe(true);
		expect(serializeOverrides(state.overrides)).toEqual({ custom: { y: "toggle-bookmark" }, removed: { n: "toggle-snapping" } });
		expect(state.keybindings.get("y")).toBe("toggle-bookmark");
		expect(state.keybindings.has("n")).toBe(false);
		expect(state.keybindings.get("s")).toBe(getDefaultShortcuts().get("s"));

		useKeybindingsStore.getState().resetToDefaults();
		expect(useKeybindingsStore.getState().isCustomized).toBe(false);
		expect(serializeOverrides(useKeybindingsStore.getState().overrides)).toEqual({ custom: {}, removed: {} });
	});

	test("putting a default back takes it out of the changes", () => {
		const store = useKeybindingsStore.getState();
		store.removeKeybinding("n");
		store.updateKeybinding({ key: "n", action: "toggle-snapping" });
		expect(useKeybindingsStore.getState().isCustomized).toBe(false);
	});
});
