import type { TActionWithOptionalArgs } from "@/actions";
import { isActionWithOptionalArgs } from "@/actions";
import type { ShortcutKey } from "@/actions/keybinding";
import { isShortcutKey } from "@/actions/keybinding";
import { isRecord } from "./persisted-state";

type Bindings = Map<ShortcutKey, TActionWithOptionalArgs>;

/**
 * A person's own changes to the default shortcuts. Saved instead of the whole set of shortcuts, so
 * defaults that change later (a new key, or another editor style's keys) reach everyone, with the
 * person's own keys on top.
 */
export interface KeybindingOverrides {
	/** Keys the person gave an action the defaults don't give them. */
	custom: Bindings;
	/** Default keys the person took off: off while the defaults give the key that same action. */
	removed: Bindings;
}

export interface PersistedKeybindingOverrides {
	custom: Record<string, string>;
	removed: Record<string, string>;
}

export const noOverrides = (): KeybindingOverrides => ({ custom: new Map(), removed: new Map() });

export const hasOverrides = ({ custom, removed }: KeybindingOverrides) => custom.size > 0 || removed.size > 0;

/** The shortcuts in use: the defaults, without the keys the person took off, with the person's own keys. */
export function applyOverrides(defaults: Bindings, { custom, removed }: KeybindingOverrides): Bindings {
	const result = new Map(defaults);
	for (const [key, action] of removed) if (result.get(key) === action) result.delete(key);
	for (const [key, action] of custom) result.set(key, action);
	return result;
}

/** What a set of shortcuts changes from the defaults. */
export function overridesBetween(defaults: Bindings, keybindings: Bindings): KeybindingOverrides {
	const { custom, removed } = noOverrides();
	for (const [key, action] of keybindings) if (defaults.get(key) !== action) custom.set(key, action);
	for (const [key, action] of defaults) if (!keybindings.has(key)) removed.set(key, action);
	return { custom, removed };
}

export function serializeOverrides({ custom, removed }: KeybindingOverrides): PersistedKeybindingOverrides {
	return { custom: Object.fromEntries(custom), removed: Object.fromEntries(removed) };
}

/**
 * Reads saved overrides. Lossy like the older format: entries with an unknown key or action are
 * dropped with a warning. Null when the shape is not overrides at all.
 */
export function decodeKeybindingOverrides({ state }: { state: unknown }): KeybindingOverrides | null {
	if (!isRecord(state) || !isRecord(state.custom) || !isRecord(state.removed)) return null;
	const dropped: Array<{ key: string; action: unknown }> = [];
	const read = (entries: Record<string, unknown>): Bindings => {
		const bindings: Bindings = new Map();
		for (const [key, action] of Object.entries(entries)) {
			if (isShortcutKey(key) && typeof action === "string" && isActionWithOptionalArgs(action)) bindings.set(key, action);
			else dropped.push({ key, action });
		}
		return bindings;
	};
	const overrides = { custom: read(state.custom), removed: read(state.removed) };
	if (dropped.length > 0) console.warn("[keybindings] Dropped invalid saved shortcuts:", dropped);
	return overrides;
}
