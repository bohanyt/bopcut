"use client";

import { useI18n } from "@/i18n/provider";
import type { TActionCategory } from "./definitions";
import { useMemo } from "react";
import { useKeybindingsStore } from "@/actions/keybindings-store";
import { ACTIONS, isActionWithOptionalArgs, type TActionWithOptionalArgs } from "@/actions";
import { formatShortcutKey } from "@/actions/shortcut-label";

export interface KeyboardShortcut {
	id: string;
	keys: string[];
	description: string;
	category: TActionCategory;
	action: TActionWithOptionalArgs;
	icon?: React.ReactNode;
}

export function useKeyboardShortcutsHelp() {
	const { locale, t } = useI18n();
	const keybindings = useKeybindingsStore((state) => state.keybindings);

	const shortcuts = useMemo(() => {
		const actionToKeys = new Map<TActionWithOptionalArgs, string[]>();

		for (const [key, action] of keybindings) {
			const existing = actionToKeys.get(action);
			if (existing) {
				existing.push(formatShortcutKey(key));
			} else {
				actionToKeys.set(action, [formatShortcutKey(key)]);
			}
		}

		// Every action a key can start, with or without a key now: one without shows as not set, so it can get one.
		const result: KeyboardShortcut[] = [];
		for (const action of Object.keys(ACTIONS)) {
			if (!isActionWithOptionalArgs(action)) continue;
			const actionDef = ACTIONS[action];
			result.push({
				id: action,
				keys: actionToKeys.get(action) ?? [],
				description: t(`shortcuts.action.${action}`),
				category: actionDef.category,
				action,
			});
		}

		return result.sort((a, b) => {
			if (a.category !== b.category) {
				return a.category.localeCompare(b.category);
			}
			return a.description.localeCompare(b.description, locale);
		});
	}, [keybindings, locale, t]);

	return {
		shortcuts,
	};
}
