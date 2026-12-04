import { useSyncExternalStore } from "react";
import type { CreateTextElement } from "@/timeline";
import { applyTextPreset, type TextStylePreset, validateTextPreset } from "./presets";

const DEFAULT_PRESET_PATH = "/api/agent/presets/default";

/**
 * The text preset that new text from the editor and imported or generated subtitles take (#6), set by
 * the person (Use as default). Agent text names its own preset and does not take it. Read once per page
 * and kept current by the changes made here; a change in another tab shows after a reload.
 */
let current: TextStylePreset | null = null;
let known = false;
let reading: Promise<TextStylePreset | null> | null = null;
const listeners = new Set<() => void>();

function set(preset: TextStylePreset | null): void {
	current = preset;
	known = true;
	for (const listener of listeners) listener();
}

async function answer(response: Response): Promise<TextStylePreset | null> {
	const body = (await response.json().catch(() => null)) as { preset?: unknown; error?: unknown } | null;
	if (!response.ok) throw new Error(typeof body?.error === "string" ? body.error : `Storage failed (${response.status})`);
	return body?.preset ? validateTextPreset(body.preset) : null;
}

/** The default preset, read from the workspace the first time. A failed read counts as none and is tried again next time. */
export function loadDefaultTextPreset(): Promise<TextStylePreset | null> {
	if (known) return Promise.resolve(current);
	if (!reading) {
		const attempt = (async () => {
			try {
				const preset = await answer(await fetch(DEFAULT_PRESET_PATH, { cache: "no-store" }));
				set(preset);
				return preset;
			} catch (error) {
				console.error("Failed to load the default text preset:", error);
				return null;
			}
		})();
		reading = attempt;
		void attempt.finally(() => {
			if (reading === attempt) reading = null;
		});
	}
	return reading;
}

/** The default preset as last read here, without waiting. */
export function getDefaultTextPreset(): TextStylePreset | null {
	return current;
}

/** Makes the preset named `name` the default, or sets none (null). Throws with the reason on failure. */
export async function setDefaultTextPreset(name: string | null): Promise<void> {
	const response = await fetch(DEFAULT_PRESET_PATH, {
		method: "PUT",
		headers: { "Content-Type": "application/json" },
		body: JSON.stringify({ name }),
	});
	set(await answer(response));
}

/** A preset saved here under the default's name is the default's new style. */
export function noteSavedTextPreset(preset: TextStylePreset): void {
	if (current && current.name === preset.name) set(preset);
}

/** New text in the default preset's style, when one is set. */
export function withDefaultTextStyle<T extends CreateTextElement>(element: T): T {
	return current ? applyTextPreset(element, current) : element;
}

const subscribe = (listener: () => void) => {
	listeners.add(listener);
	return () => listeners.delete(listener);
};
const currentName = () => current?.name ?? null;

/** The default preset's name in a component, or null. */
export function useDefaultTextPresetName(): string | null {
	return useSyncExternalStore(subscribe, currentName, currentName);
}

/** Tests: nothing read yet. */
export function resetDefaultTextPreset(): void {
	current = null;
	known = false;
	reading = null;
	for (const listener of listeners) listener();
}
