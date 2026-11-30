import { getPersistedKeybindingsState } from "../persisted-state";

// Shift+Q splits, removes the left part and closes the gap, unless the user put that key on another action.
export function v16ToV17({ state }: { state: unknown }): unknown {
	const v16 = getPersistedKeybindingsState({ state });
	if (!v16 || v16.keybindings["shift+q"]) return state;
	return { ...v16, keybindings: { ...v16.keybindings, "shift+q": "split-left-close" } };
}
