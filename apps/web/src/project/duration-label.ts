import { TICKS_PER_SECOND } from "@/wasm/ticks";

const pad = (value: number) => String(value).padStart(2, "0");

/**
 * A project's length as its card and its info dialog show it: MM:SS, or HH:MM:SS from an hour on,
 * in whole seconds rounded down, as the editor's timecode writes it. Plain TypeScript, so the project
 * list does not load the editor's wasm for it.
 */
export function formatProjectDuration(duration: number): string {
	if (!Number.isFinite(duration)) return "";
	const total = Math.floor(Math.max(0, duration) / TICKS_PER_SECOND);
	const seconds = pad(total % 60);
	if (total < 3600) return `${pad(Math.floor(total / 60))}:${seconds}`;
	return `${pad(Math.floor(total / 3600))}:${pad(Math.floor(total / 60) % 60)}:${seconds}`;
}
