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
