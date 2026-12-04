import { useSyncExternalStore } from "react";
import type { CreateTextElement } from "@/timeline";
import { FONT_WAIT_MS, loadFonts } from "@/fonts/google-fonts";
import { waitAtMost } from "@/utils/abort";
import { applyTextPreset, type TextStylePreset, validateTextPreset } from "./presets";

const DEFAULT_PRESET_PATH = "/api/agent/presets/default";

/**
 * The text preset that new text from the editor and imported or generated subtitles take (#6), set by
 * the person (Use as default). Agent text names its own preset and does not take it. Kept current by the
 * changes made here, and read again when text or subtitles are added from the panels (and when those
 * panels open or a text drag starts), so a default changed elsewhere (the agent API, the file, another
 * tab) applies without a reload (#1167). One read per such action, never on a timer.
 */
let current: TextStylePreset | null = null;
let known = false;
let reading: Promise<TextStylePreset | null> | null = null;
/** Bumped by each change made here: a read that started before one does not undo it. */
let changes = 0;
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
	return known ? Promise.resolve(current) : read();
}

/** The default preset read again from the workspace (one read for callers at once); on failure, the last one read. */
export function refreshDefaultTextPreset(): Promise<TextStylePreset | null> {
	return read();
}

function read(): Promise<TextStylePreset | null> {
	if (!reading) {
		const attempt = (async () => {
			const at = changes;
			try {
				const preset = await answer(await fetch(DEFAULT_PRESET_PATH, { cache: "no-store" }));
				if (at === changes) set(preset);
				return current;
			} catch (error) {
				console.error("Failed to load the default text preset:", error);
				// The last one read (none at first), or one set here meanwhile.
				return current;
			}
		})();
		reading = attempt;
		void attempt.finally(() => {
			if (reading === attempt) reading = null;
		});
	}
	return reading;
}

/**
 * The default preset read again, with its font loaded (at most FONT_WAIT_MS), for text that is measured
 * as it is added: measured in a fallback font, it is sized or placed for other lines.
 */
export async function prepareDefaultTextPreset(): Promise<TextStylePreset | null> {
	const preset = await refreshDefaultTextPreset();
	const family = preset?.style.fontFamily;
	if (typeof family === "string" && family) await waitAtMost(loadFonts({ families: [family] }), FONT_WAIT_MS);
	return preset;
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
	const preset = await answer(response);
	changes++;
	set(preset);
}

/** A preset saved here under the default's name is the default's new style. */
export function noteSavedTextPreset(preset: TextStylePreset): void {
	if (current && current.name === preset.name) {
		changes++;
		set(preset);
	}
}

/** New text in the default preset's style (or `preset`'s, as prepared for it), when one is set. */
export function withDefaultTextStyle<T extends CreateTextElement>(element: T, preset: TextStylePreset | null = current): T {
	return preset ? applyTextPreset(element, preset) : element;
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
	changes++;
	for (const listener of listeners) listener();
}
