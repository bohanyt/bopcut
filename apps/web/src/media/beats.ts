// The beats of a media file's music, as they are kept with it (see sounds/beats.ts for how they are found).

/** At most this many beats per file: over an hour of the fastest music. */
const MAX_BEATS = 20_000;

export type MediaBeats = {
	/** When each beat falls, in seconds of the file, earliest first. Empty: no steady beat was found. */
	at: number[];
	/** The first beat in `at` that starts a bar; each fourth one after it starts another. */
	bar: number;
	/** The person hid them: they are not marked on clips, and nothing snaps to them. */
	hidden?: boolean;
};

/** Beats from storage or the server, checked. Null when the value is not such a list. */
export function parseMediaBeats(value: unknown): MediaBeats | null {
	if (!value || typeof value !== "object") return null;
	const { at, bar, hidden } = value as { at?: unknown; bar?: unknown; hidden?: unknown };
	if (!Array.isArray(at) || at.length > MAX_BEATS || !Number.isInteger(bar) || (bar as number) < 0) return null;
	let last = 0;
	for (const time of at) {
		if (typeof time !== "number" || !Number.isFinite(time) || time < last) return null;
		last = time;
	}
	return { at, bar: bar as number, ...(hidden === true && { hidden: true }) };
}

/** The beats to show and snap to, if the file has any. */
export const shownBeats = (media: { beats?: MediaBeats } | undefined): MediaBeats | null =>
	media?.beats && !media.beats.hidden && media.beats.at.length > 0 ? media.beats : null;
