import { getPersistedKeybindingsState } from "../persisted-state";

// I and O mark In and Out, Alt+X clears them, Shift+Delete and Shift+Backspace cut the marked range,
// on each key the user has not put on another action.
const ADDED = {
	i: "mark-in",
	o: "mark-out",
	"alt+x": "clear-range-marks",
	"shift+delete": "cut-marked-range",
	"shift+backspace": "cut-marked-range",
} as const;

export function v17ToV18({ state }: { state: unknown }): unknown {
	const v17 = getPersistedKeybindingsState({ state });
	if (!v17) return state;
	const keybindings = { ...v17.keybindings };
	for (const [key, action] of Object.entries(ADDED)) if (!keybindings[key]) keybindings[key] = action;
	return { ...v17, keybindings };
}
