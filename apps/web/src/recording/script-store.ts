import { create } from "zustand";

/**
 * The Script panel's state: whether it is open, the line being read (and its code, for naming takes)
 * and how it scrolls; kept across projects.
 */
export const useScriptPanel = create<{ open: boolean; current: number; currentCode: string | null; speed: number; size: number }>(() => ({
	open: false, current: 0, currentCode: null, speed: 40, size: 28,
}));

/** The code of the script line on screen, when the Script panel is open and the script has codes. */
export function scriptLineInView(): string | null {
	const { open, currentCode } = useScriptPanel.getState();
	return open ? currentCode : null;
}

/** A take's name with the script lines it covers: `Voice 3 · A03` or `Voice 3 · A03–A05`. */
export function takeNameWithLines(base: string, from: string | null, to: string | null): string {
	if (!from && !to) return base;
	const first = from ?? to;
	const last = to ?? from;
	return `${base} · ${first === last ? first : `${first}–${last}`}`;
}

/**
 * The number in the name the recorder gave a take, in any of the languages of `templates`: `Voice 3`,
 * `Voice 3.wav` and `Voice 3 · A03–A05` are all take 3. Null when somebody else named it.
 */
export function takeNumber(name: string, templates: readonly string[]): number | null {
	for (const template of templates) {
		const [before, after = ""] = template.split("{number}").map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
		const match = new RegExp(`^${before}(\\d+)${after}(?:\\.wav)?(?: · .*)?$`, "iu").exec(name.trim());
		if (match) return Number(match[1]);
	}
	return null;
}

/** The first and last script line a take is named after; null when its name has none. */
export function linesOfTake(name: string): [from: string, to: string] | null {
	const codes = / · ([a-z]{1,4}\d{1,4}[a-z]?)(?:–([a-z]{1,4}\d{1,4}[a-z]?))?$/i.exec(name);
	return codes && [codes[1].toUpperCase(), (codes[2] ?? codes[1]).toUpperCase()];
}
