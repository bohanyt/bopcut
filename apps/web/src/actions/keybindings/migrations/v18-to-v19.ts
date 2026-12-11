import { isActionWithOptionalArgs } from "@/actions";
import { isShortcutKey } from "@/actions/keybinding";
import { getPersistedKeybindingsState, normalizePersistedShortcutKey } from "../persisted-state";
import { V18_DEFAULTS } from "./v18-defaults";

/**
 * Version 19 saves only what the person changed from the defaults (see `KeybindingOverrides`):
 * keys they gave an action, and default keys they took off. A set never customized has no changes,
 * so it follows the defaults from now on.
 */
export function v18ToV19({ state }: { state: unknown }): unknown {
	const v18 = getPersistedKeybindingsState({ state });
	if (!v18) return state;
	if (!v18.isCustomized) return { custom: {}, removed: {} };

	// As reading version 18 did: "esc" is Esc, unless the set also has Esc itself, and an entry with an
	// unknown key or action is left out, so a default key it was on stays off.
	const keybindings: Record<string, string> = {};
	const dropped: Array<{ key: string; action: string }> = [];
	for (const [rawKey, action] of Object.entries(v18.keybindings)) {
		if (action === undefined) continue;
		const key = normalizePersistedShortcutKey(rawKey);
		if (rawKey !== key && key in v18.keybindings) continue;
		if (!isShortcutKey(key) || !isActionWithOptionalArgs(action)) dropped.push({ key: rawKey, action });
		else keybindings[key] = action;
	}
	if (dropped.length > 0) {
		console.warn("[keybindings] Dropped invalid saved shortcuts:", dropped);
		// Nothing usable was saved: version 18 kept the defaults then.
		if (Object.keys(keybindings).length === 0) return { custom: {}, removed: {} };
	}

	const custom: Record<string, string> = {};
	const removed: Record<string, string> = {};
	for (const [key, action] of Object.entries(keybindings)) if (V18_DEFAULTS[key] !== action) custom[key] = action;
	for (const [key, action] of Object.entries(V18_DEFAULTS)) if (!(key in keybindings)) removed[key] = action;
	return { custom, removed };
}
