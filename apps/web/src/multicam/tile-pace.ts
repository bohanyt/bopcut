// How often the angles beside the preview are drawn while the clip plays (#1816). The picture comes first: they
// are drawn just after it, less often as soon as it comes late too often, and more often again after a calm while.

/** Pictures a second, from the most to the least. */
const RATES = [15, 8, 4, 2];
/** A picture this many frames after the one before it is late: one was left out. */
const LATE = 1.6;
/** Of the pictures in a second, this many late ones are too many. A cut can make one late by itself. */
const TOO_MANY = 0.1;
const FEWEST_TOO_MANY = 3;
const SECOND = 1000;
/** Calm time before they are drawn more often. Twice as long each time that made the picture late again, until the most is kept that long. */
const CALM_MS = { first: 4 * SECOND, most: 64 * SECOND };
/** Late pictures this soon after they are drawn more often come from that. */
const PROVES_MS = 3 * SECOND;

/** `few`: never more than the least, as on a phone. */
export function createTilePace({ few = false }: { few?: boolean } = {}) {
	const best = few ? RATES.length - 1 : 0;
	let level = best;
	let calm = CALM_MS.first;
	let changed = -Infinity;
	let raised = -Infinity;
	let before = -Infinity;
	let second = -Infinity;
	let late = 0;
	let due = -Infinity;
	return {
		/** The picture was drawn `now` (ms); `frameMs`: the time from one to the next. Whether the angles are drawn after it. */
		shown(now: number, frameMs: number): boolean {
			const gap = now - before;
			before = now;
			if (gap > SECOND) {
				// Playback starts, or went on after something else.
				second = now;
				late = 0;
			} else if (gap > LATE * frameMs) late++;
			if (now - second >= SECOND) {
				if (late >= Math.max(FEWEST_TOO_MANY, (TOO_MANY * SECOND) / frameMs)) {
					if (now - raised <= PROVES_MS) calm = Math.min(CALM_MS.most, calm * 2);
					level = Math.min(RATES.length - 1, level + 1);
					changed = now;
				} else if (level === best) {
					if (now - changed >= calm) calm = CALM_MS.first;
				} else if (now - changed >= (raised === changed ? CALM_MS.first : calm)) {
					// The first step up waits longest; once that is kept the next ones follow.
					level--;
					changed = raised = now;
				}
				second = now;
				late = 0;
			}
			if (now < due) return false;
			// Pictures do not come at even times: half a frame early is on time.
			due = now + SECOND / RATES[level] - frameMs / 2;
			return true;
		},
		rate: () => RATES[level],
	};
}
