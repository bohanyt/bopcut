export type PersistedKeybindingConfig = Record<string, string | undefined>;

export interface PersistedKeybindingsState {
	keybindings: PersistedKeybindingConfig;
	isCustomized: boolean;
}

/** Older versions saved Esc as "esc". */
export function normalizePersistedShortcutKey(key: string): string {
	if (key === "esc") return "escape";
	const separator = key.lastIndexOf("+");
	if (separator > 0 && key.slice(separator + 1) === "esc") {
		return `${key.slice(0, separator + 1)}escape`;
	}
	return key;
}

export function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function getPersistedKeybindingsState({
	state,
}: {
	state: unknown;
}): PersistedKeybindingsState | null {
	if (!isRecord(state)) return null;

	const { keybindings, isCustomized } = state;
	if (!isRecord(keybindings) || typeof isCustomized !== "boolean") {
		return null;
	}

	const normalizedKeybindings: PersistedKeybindingConfig = {};
	for (const [key, action] of Object.entries(keybindings)) {
		if (action !== undefined && typeof action !== "string") {
			return null;
		}

		normalizedKeybindings[key] = action;
	}

	return {
		keybindings: normalizedKeybindings,
		isCustomized,
	};
}
