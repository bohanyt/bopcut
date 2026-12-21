// The pause lengths a person last tightened with: the next take starts from them.
import { DEFAULT_PAUSE_OPTIONS, type PauseOptions } from "./tighten-pauses";

const KEY = "bopcut-pause-lengths";

/** Whether these lengths can be used: what is kept on both sides fits in the shortest pause. */
export const validPauseLengths = ({ minPause, keep }: Pick<PauseOptions, "minPause" | "keep">): boolean =>
	minPause >= 0.1 && minPause <= 5 && keep >= 0 && keep <= 1 && keep * 2 <= minPause;

/** The lengths last used, else the usual ones. The pause level is each take's own, so it is not kept. */
export function lastPauseOptions(): PauseOptions {
	try {
		const { minPause, keep, fillers } = JSON.parse(localStorage.getItem(KEY) ?? "{}");
		if (typeof minPause === "number" && typeof keep === "number" && validPauseLengths({ minPause, keep })) {
			return { ...DEFAULT_PAUSE_OPTIONS, minPause, keep, fillers: fillers !== false };
		}
	} catch {
		// Blocked or damaged storage: the usual lengths.
	}
	return DEFAULT_PAUSE_OPTIONS;
}

export function rememberPauseOptions({ minPause, keep, fillers }: PauseOptions): void {
	try {
		localStorage.setItem(KEY, JSON.stringify({ minPause, keep, fillers }));
	} catch {
		// Tightening also works when browser storage is blocked.
	}
}
