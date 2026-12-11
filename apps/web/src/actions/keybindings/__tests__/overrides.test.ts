import { afterEach, describe, expect, mock, test } from "bun:test";
import { getDefaultShortcuts, type TActionWithOptionalArgs } from "@/actions";
import type { ShortcutKey } from "@/actions/keybinding";
import { useKeybindingsStore } from "@/actions/keybindings-store";
import { CURRENT_VERSION, runMigrations } from "../migrations";
import { V18_DEFAULTS } from "../migrations/v18-defaults";
import { v18ToV19 } from "../migrations/v18-to-v19";
import { applyOverrides, decodeKeybindingOverrides, overridesBetween, serializeOverrides } from "../overrides";
import { decodePersistedKeybindingsState } from "../persistence";

type Bindings = Map<ShortcutKey, TActionWithOptionalArgs>;
const bindings = (entries: Record<string, string>) => new Map(Object.entries(entries)) as Bindings;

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

	test("a saved set from before version 19 reads back as the same shortcuts", () => {
		const v18 = { keybindings: { ...V18_DEFAULTS, y: "toggle-bookmark", "shift+r": undefined }, isCustomized: true };
		const before = decodePersistedKeybindingsState({ state: v18 });
		const after = decodePersistedKeybindingsState({ state: runMigrations({ state: v18, fromVersion: 18 }) });
		expect(after?.keybindings).toEqual(before?.keybindings);
		expect(after?.isCustomized).toBe(true);
	});

	test("version 18's defaults are bopcut's defaults today", () => {
		// Proves the frozen copy was right when it was made. When the defaults change, delete this test;
		// never change V18_DEFAULTS (docs/actions.md).
		expect(Object.fromEntries(getDefaultShortcuts())).toEqual(V18_DEFAULTS as Record<string, TActionWithOptionalArgs>);
	});
});

describe("the shortcuts store", () => {
	afterEach(() => useKeybindingsStore.getState().resetToDefaults());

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
