"use client";

import { useLayoutEffect } from "react";
import { create } from "zustand";
import { persist, type PersistOptions } from "zustand/middleware";
import type { TActionWithOptionalArgs } from "@/actions";
import type { EditorStyle } from "@/editor/editor-style";
import { isTypableDOMElement } from "@/utils/browser";
import { isAppleDevice } from "@/utils/platform";
import type {
	Key,
	KeybindingConfig,
	ModifierKeys,
	ShortcutKey,
} from "@/actions/keybinding";
import { isKey } from "@/actions/keybinding";
import { runMigrations, CURRENT_VERSION } from "./keybindings/migrations";
import { normalizePersistedShortcutKey } from "./keybindings/persisted-state";
import { styleDefaultShortcuts } from "./keybindings/style-shortcuts";
import {
	applyOverrides,
	decodeKeybindingOverrides,
	hasOverrides,
	noOverrides,
	overridesBetween,
	serializeOverrides,
	type KeybindingOverrides,
	type PersistedKeybindingOverrides,
} from "./keybindings/overrides";

export interface KeybindingConflict {
	key: ShortcutKey;
	existingAction: TActionWithOptionalArgs;
	newAction: TActionWithOptionalArgs;
}

interface KeybindingsState {
	/** The shortcuts in use: the editor style's defaults with the person's own changes. */
	keybindings: Map<ShortcutKey, TActionWithOptionalArgs>;
	/** The person's own changes, which are what is saved. They stay on top of every style's keys. */
	overrides: KeybindingOverrides;
	/** The editor style whose keys are the defaults. Not saved: it comes from the editor style setting. */
	editorStyle: EditorStyle;
	isCustomized: boolean;
	overlayDepth: number;
	openOverlayIds: string[];
	isLoadingProject: boolean;
	isRecording: boolean;

	updateKeybinding: (params: {
		key: ShortcutKey;
		action: TActionWithOptionalArgs;
	}) => void;
	removeKeybinding: (key: ShortcutKey) => void;
	resetToDefaults: () => void;
	setEditorStyle: (style: EditorStyle) => void;
	importKeybindings: (config: KeybindingConfig) => void;
	exportKeybindings: () => Record<string, TActionWithOptionalArgs>;
	openOverlay: (overlayId: string) => void;
	closeOverlay: (overlayId: string) => void;
	setLoadingProject: (loading: boolean) => void;
	setIsRecording: (isRecording: boolean) => void;
	validateKeybinding: (params: {
		key: ShortcutKey;
		action: TActionWithOptionalArgs;
	}) => KeybindingConflict | null;
	getKeybindingsForAction: (action: TActionWithOptionalArgs) => ShortcutKey[];
	getKeybindingString: (ev: KeyboardEvent) => ShortcutKey | null;
}

/**
 * The shortcuts in use and the changes they make, for a set the person changed in `style`. Changes
 * that only show in other styles stay: a default key taken off there, and an own key that this
 * style happens to give the same tool. A key holds one taken-off tool, the one from this style first.
 */
function withKeybindings(
	style: EditorStyle,
	keybindings: Map<ShortcutKey, TActionWithOptionalArgs>,
	previous: KeybindingOverrides,
) {
	const defaults = styleDefaultShortcuts(style);
	const overrides = overridesBetween(defaults, keybindings);
	for (const [key, action] of previous.removed) {
		if (defaults.get(key) !== action && !overrides.removed.has(key)) overrides.removed.set(key, action);
	}
	for (const [key, action] of previous.custom) {
		if (defaults.get(key) === action && keybindings.get(key) === action) overrides.custom.set(key, action);
	}
	return { keybindings, overrides, isCustomized: hasOverrides(overrides) };
}

function withOverrides(style: EditorStyle, overrides: KeybindingOverrides) {
	return { keybindings: applyOverrides(styleDefaultShortcuts(style), overrides), overrides, isCustomized: hasOverrides(overrides) };
}

/** How the store saves and loads. Exported for tests, which have no storage to load from. */
export const keybindingsPersistOptions: PersistOptions<KeybindingsState, unknown> = {
	name: "opencut-keybindings",
	version: CURRENT_VERSION,
	// Only the person's changes: defaults that change later still reach them.
	partialize: (state): PersistedKeybindingOverrides => serializeOverrides(state.overrides),
	migrate: (persisted, version) => runMigrations({ state: persisted, fromVersion: version }),
	merge: (persisted, current) => {
		const overrides = decodeKeybindingOverrides({ state: persisted });
		if (!overrides) {
			if (persisted !== undefined) console.warn("[keybindings] Saved shortcuts have an unexpected shape; keeping the defaults.", persisted);
			return current;
		}
		return { ...current, ...withOverrides(current.editorStyle, overrides) };
	},
};

function isDOMElement(element: EventTarget | null): element is HTMLElement {
	return element instanceof HTMLElement;
}

export const useKeybindingsStore = create<KeybindingsState>()(
	persist(
		(set, get) => ({
			...withOverrides("bopcut", noOverrides()),
			editorStyle: "bopcut",
			overlayDepth: 0,
			openOverlayIds: [],
			isLoadingProject: false,
			isRecording: false,

			openOverlay: (overlayId) =>
				set((s) => {
					const openOverlayIds = s.openOverlayIds.includes(overlayId)
						? s.openOverlayIds
						: [...s.openOverlayIds, overlayId];
					return {
						openOverlayIds,
						overlayDepth: openOverlayIds.length,
					};
				}),
			closeOverlay: (overlayId) =>
				set((s) => {
					const openOverlayIds = s.openOverlayIds.filter(
						(id) => id !== overlayId,
					);
					return {
						openOverlayIds,
						overlayDepth: openOverlayIds.length,
					};
				}),
			setLoadingProject: (loading) => {
				set({ isLoadingProject: loading });
			},

			updateKeybinding: ({ key, action }) => {
				set((state) => {
					const next = new Map(state.keybindings);
					next.set(key, action);
					return withKeybindings(state.editorStyle, next, state.overrides);
				});
			},

			removeKeybinding: (key) => {
				set((state) => {
					const next = new Map(state.keybindings);
					next.delete(key);
					return withKeybindings(state.editorStyle, next, state.overrides);
				});
			},

			resetToDefaults: () => {
				set((state) => withOverrides(state.editorStyle, noOverrides()));
			},

			setEditorStyle: (style) => {
				set((state) => (state.editorStyle === style ? state : { editorStyle: style, ...withOverrides(style, state.overrides) }));
			},

			importKeybindings: (config) => {
				const next = new Map<ShortcutKey, TActionWithOptionalArgs>();
				for (const [rawKey, action] of Object.entries(config)) {
					if (typeof rawKey !== "string" || rawKey.length === 0) {
						throw new Error(`Invalid key format: ${rawKey}`);
					}
					if (action === undefined) continue;
					// Older files saved Esc as "esc", which no key press gives: it is Esc, unless the file also has Esc itself.
					const key = normalizePersistedShortcutKey(rawKey);
					if (key !== rawKey && key in config) continue;
					// Public type's keys are `ShortcutKey`; trust the caller's typing.
					// eslint-disable-next-line @typescript-eslint/no-unsafe-type-assertion
					next.set(key as ShortcutKey, action);
				}
				// An imported set replaces the person's changes in every style.
				set((state) => withKeybindings(state.editorStyle, next, noOverrides()));
			},

			exportKeybindings: () => {
				return Object.fromEntries(get().keybindings);
			},

			validateKeybinding: ({ key, action }) => {
				const existingAction = get().keybindings.get(key);
				if (existingAction && existingAction !== action) {
					return {
						key,
						existingAction,
						newAction: action,
					};
				}
				return null;
			},
			setIsRecording: (isRecording) => {
				set({ isRecording });
			},

			getKeybindingsForAction: (action) => {
				const result: ShortcutKey[] = [];
				for (const [key, mapped] of get().keybindings) {
					if (mapped === action) result.push(key);
				}
				return result;
			},

			getKeybindingString: (ev) => generateKeybindingString(ev),
		}),
		keybindingsPersistOptions,
	),
);

/** Makes the shortcuts follow the editor style: its keys are the defaults, under the person's own. */
export function useStyleShortcuts(style: EditorStyle) {
	useLayoutEffect(() => useKeybindingsStore.getState().setEditorStyle(style), [style]);
}

function generateKeybindingString(ev: KeyboardEvent): ShortcutKey | null {
	const target = ev.target;
	const modifierKey = getActiveModifier(ev);
	const key = getPressedKey(ev);
	if (!key) return null;

	if (modifierKey) {
		if (
			modifierKey === "shift" &&
			isDOMElement(target) &&
			isTypableDOMElement({ element: target })
		) {
			return null;
		}

		return `${modifierKey}+${key}`;
	}

	if (isDOMElement(target) && isTypableDOMElement({ element: target })) {
		return null;
	}

	return key;
}

function getPressedKey(ev: KeyboardEvent): Key | null {
	const raw = (ev.key ?? "").toLowerCase();
	const code = ev.code ?? "";

	if (code === "Space" || raw === " " || raw === "spacebar" || raw === "space")
		return "space";

	if (raw === "arrowup") return "up";
	if (raw === "arrowdown") return "down";
	if (raw === "arrowleft") return "left";
	if (raw === "arrowright") return "right";

	// By position, so Shift+] stays "shift+]" (not "}") and other layouts reach the same keys.
	if (code === "BracketLeft") return "[";
	if (code === "BracketRight") return "]";
	// Premiere Pro's Extract. By position, like the brackets: the key right of L on a US keyboard, also
	// where it is a dead key (US-International) or prints another character (German Ä, French ù).
	if (code === "Quote") return "'";
	// Timeline zoom, by position too: Shift+= stays "shift+=" (not "+"). The number pad's + and - as well.
	if (code === "Equal" || code === "NumpadAdd") return "=";
	if (code === "Minus" || code === "NumpadSubtract") return "-";

	if (code.startsWith("Key")) {
		const letter = code.slice(3).toLowerCase();
		if (isKey(letter)) return letter;
	}

	// Use physical key position for AZERTY and other non-QWERTY layouts.
	if (code.startsWith("Digit")) {
		const digit = code.slice(5);
		if (isKey(digit)) return digit;
	}

	if (isKey(raw)) return raw;
	return null;
}

function getActiveModifier(ev: KeyboardEvent): ModifierKeys | null {
	const ctrl = isAppleDevice() ? ev.metaKey : ev.ctrlKey;
	const alt = ev.altKey;
	const shift = ev.shiftKey;

	if (ctrl && alt && shift) return "ctrl+alt+shift";
	if (ctrl && alt) return "ctrl+alt";
	if (ctrl && shift) return "ctrl+shift";
	if (alt && shift) return "alt+shift";
	if (ctrl) return "ctrl";
	if (alt) return "alt";
	if (shift) return "shift";
	return null;
}
