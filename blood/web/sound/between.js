// What a sound is between two of its samples: the waves that fit its rate and no others. A curve drawn through a few
// samples takes from the highest tones and adds ones that were never there; music of 44,100 samples a second in a mix
// of 48,000 falls between them nearly everywhere.

/** So many waves on each side count. */
const WAVES = 12;
/** Places between two samples. A file of 44,100 in a mix of 48,000 only meets a hundred and sixty of them, all among these. */
const FINE = 960;
/** So much faster is the next set of shares made for. */
const STEP = 1 / 16;

const made = new Map();

/**
 * For reading every `every`-th sample (1 and less: nothing has to be left out): `{ half, shares }`. The value at a place
 * is the sum of the samples from `half - 1` before it on, `2 * half` of them, each times its share, in the row of `rowOf`.
 */
export function between(every) {
	const wide = Math.max(1, Math.ceil((every - 1e-3) / STEP) * STEP);
	let one = made.get(wide);
	if (one) return one;
	const half = Math.ceil(WAVES * wide);
	const shares = new Float32Array((FINE + 1) * 2 * half);
	for (let row = 0; row <= FINE; row++) {
		let all = 0;
		const first = row * 2 * half;
		for (let k = 0; k < 2 * half; k++) {
			const x = (k - half + 1 - row / FINE) / wide;
			const share = Math.abs(x) >= WAVES ? 0 : x === 0 ? 1 : (Math.sin(Math.PI * x) / (Math.PI * x)) * Math.cos((Math.PI * x) / (2 * WAVES)) ** 2;
			shares[first + k] = share;
			all += share;
		}
		for (let k = 0; k < 2 * half; k++) shares[first + k] /= all;
	}
	made.set(wide, (one = { half, shares }));
	if (made.size > 12) made.delete(made.keys().next().value);
	return one;
}

/** Where the shares for a place begin, `part` of the way from one sample to the next. */
export const rowOf = (part, half) => Math.round(part * FINE) * 2 * half;
