import { useKeybindingsStore } from "@/actions/keybindings-store";
import type { TActionWithOptionalArgs } from "@/actions/types";
import { getPlatformAlternateKey, getPlatformSpecialKey } from "@/utils/platform";

const KEY_NAMES: Readonly<Record<string, string>> = {
	shift: "Shift",
	left: "←",
	right: "→",
	up: "↑",
	down: "↓",
	space: "Space",
	home: "Home",
	end: "End",
	enter: "Enter",
	tab: "Tab",
	escape: "Esc",
	esc: "Esc",
	delete: "Delete",
	backspace: "Backspace",
};

/** A shortcut as people read it: "ctrl+shift+z" is "Ctrl+Shift+Z" (⌘ and ⌥ on Apple devices). */
export function formatShortcutKey(key: string): string {
	return key
		.split("+")
		.map((part) => {
			if (part === "ctrl") return getPlatformSpecialKey();
			if (part === "alt") return getPlatformAlternateKey();
			return KEY_NAMES[part] ?? part.toUpperCase();
		})
		.join("+");
}

/** The first key set now for `action` (the person's own keys, not the defaults), or "" when it has none. */
export function shortcutOf({
	keybindings,
	action,
}: {
	keybindings: ReadonlyMap<string, TActionWithOptionalArgs>;
	action: TActionWithOptionalArgs;
}): string {
	for (const [key, bound] of keybindings) {
		if (bound === action) return formatShortcutKey(key);
	}
	return "";
}

/** `shortcutOf` for a menu or tooltip that is open: it follows changes made in Shortcuts. */
export function useActionShortcut(action: TActionWithOptionalArgs): string {
	return useKeybindingsStore((state) => shortcutOf({ keybindings: state.keybindings, action }));
}
