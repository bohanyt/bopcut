// Where a film changes from one scene to another: at once, or little by little. It is told by pictures of 64 points
// across. A camera that swings, somebody who runs by, a flash and a lamp that goes on are no other scene.

/** Pictures of this many points a side are compared. */
export const CUTS_SIZE = 64;
/** The least two scenes differ, of 255; and how much more than the pictures around do. */
const LEAST = 7;
const TIMES = 3;
/** Pictures before and after that say what is usual; and so many a flash lasts at most, in seconds. */
const AROUND = 8;
const FLASH = 0.35;
/** How long a slow change can take, in seconds, and how far its middle may be from the mean of both ends. */
const SLOW = [0.3, 0.6, 0.9, 1.3];
const BLEND = 0.45;
/** So sure a change must be to be told. */
const TOLD = 0.5;
/** Who asks for faint ones too hears of changes at once from this share of `LEAST` and `TIMES` on: 0.24 sure. */
const FAINT = 0.4;

/** Fields of so many points a side are compared, each with those of the other picture up to so many points away. */
const FIELD = 4;
const AWAY = 3;

/**
 * How much two pictures differ, of 255: each field against the place around it in the other picture that is most like it,
 * so that a thing that moves is the same. When the pattern stays, and only the light is another, it counts less.
 */
export function differ(a, b) {
	const { width, height } = a;
	let [sum, count] = [0, 0];
	for (let top = 0; top + FIELD <= height; top += FIELD)
		for (let left = 0; left + FIELD <= width; left += FIELD) {
			let least = Infinity;
			for (let dy = -AWAY; dy <= AWAY; dy++)
				for (let dx = -AWAY; dx <= AWAY; dx++) {
					if (left + dx < 0 || top + dy < 0 || left + dx + FIELD > width || top + dy + FIELD > height) continue;
					let off = 0;
					for (let y = top; y < top + FIELD && off < least; y++)
						for (let x = left; x < left + FIELD; x++) {
							const [i, k] = [y * width + x, (y + dy) * width + x + dx];
							off += Math.abs(a.data[i] - b.data[k]) + (a.u ? Math.abs(a.u[i] - b.u[k]) + Math.abs(a.v[i] - b.v[k]) : 0);
						}
					if (off < least) least = off;
				}
			sum += least;
			count += FIELD * FIELD;
		}
	return (sum / count) * (1 - Math.max(0, alike(a, b)) ** 2);
}

/** How alike the patterns of two pictures are, laid on each other as well as goes by moving one a little. */
function alike({ width, height, data: a }, { data: b }) {
	let best = -1;
	for (let dy = -4; dy <= 4; dy += 2)
		for (let dx = -6; dx <= 6; dx += 2) {
			let [n, sa, sb, aa, bb, ab] = [0, 0, 0, 0, 0, 0];
			for (let y = Math.max(0, -dy); y < Math.min(height, height - dy); y++)
				for (let x = Math.max(0, -dx); x < Math.min(width, width - dx); x++) {
					const [p, q] = [a[y * width + x], b[(y + dy) * width + x + dx]];
					n++;
					sa += p;
					sb += q;
					aa += p * p;
					bb += q * q;
					ab += p * q;
				}
			const [va, vb] = [aa - (sa * sa) / n, bb - (sb * sb) / n];
			if (va > n && vb > n) best = Math.max(best, (ab - (sa * sb) / n) / Math.sqrt(va * vb));
		}
	return best;
}

/** The means of fields: what moves a little changes them little. */
function coarse({ width, height, data }) {
	const [cols, rows] = [Math.floor(width / FIELD), Math.floor(height / FIELD)];
	const out = new Float32Array(cols * rows);
	for (let y = 0; y < rows * FIELD; y++) for (let x = 0; x < cols * FIELD; x++) out[Math.floor(y / FIELD) * cols + Math.floor(x / FIELD)] += data[y * width + x] / FIELD ** 2;
	return out;
}

/** How far the middle of a slow change is from the mean of its ends, as a share of what these differ. */
function unblended(...pictures) {
	const [a, middle, b] = pictures.map(coarse);
	let [off, all] = [0, 0];
	for (let i = 0; i < a.length; i++) {
		off += Math.abs(middle[i] - (a[i] + b[i]) / 2);
		all += Math.abs(a[i] - b[i]) / 2;
	}
	return all > a.length * 2 ? off / all : 1;
}

const middleOf = (list) => [...list].sort((a, b) => a - b)[list.length >> 1] ?? 0;

/** Goes through the pictures of a film in their order. `next` answers the changes that are certain by now, `end` the last ones. */
export class Cuts {
	/** `{ time, picture, step }`: `step` is how much it differs from the one before. The last seconds only. */
	#seen = [];
	#judged = 0;
	#looked = -Infinity;
	#slow = [];
	#told = [];
	#past = [];
	#least = 1;

	constructor({ faint = false } = {}) {
		if (faint) this.#least = FAINT;
	}

	next(time, picture) {
		const last = this.#seen.at(-1);
		this.#seen.push({ time, picture, step: last ? differ(last.picture, picture) : 0 });
		if (time - this.#looked >= 0.1) {
			this.#looked = time;
			for (const wide of SLOW) this.#lookSlow(wide);
		}
		return this.#judge(time);
	}

	end() {
		return this.#judge(Infinity);
	}

	/** Judges the pictures that have enough after them. */
	#judge(now) {
		while (this.#judged < this.#seen.length && (now === Infinity || (this.#seen.length - this.#judged > AROUND && now - this.#seen[this.#judged].time > FLASH + 0.05))) {
			const found = this.#cutAt(this.#judged);
			if (found) this.#told.push(found);
			this.#judged++;
		}
		// What is behind both kinds of look is forgotten.
		const keep = (now === Infinity ? (this.#seen.at(-1)?.time ?? 0) : now) - 2 * SLOW.at(-1) - 0.3;
		while (this.#judged > AROUND + 2 && this.#seen[0].time < keep) {
			this.#seen.shift();
			this.#judged--;
		}
		return this.#hand(now);
	}

	#cutAt(i) {
		const { time, picture, step } = this.#seen[i];
		if (i === 0 || step < this.#least * LEAST) return null;
		const around = this.#seen.slice(Math.max(1, i - AROUND), i + AROUND + 1).filter((one) => one.time !== time);
		const usual = middleOf(around.map((one) => one.step));
		const strong = step / (TIMES * usual + LEAST);
		if (strong < this.#least) return null;
		// Of a few large steps in a row the largest is the cut.
		if (this.#seen.slice(Math.max(1, i - 2), i + 3).some((one) => one.step > step)) return null;
		// A flash: what was before it comes back, or this is where it comes back.
		const before = this.#seen[i - 1].picture;
		for (let k = i + 1; k < this.#seen.length && this.#seen[k].time - time <= FLASH; k++) if (differ(before, this.#seen[k].picture) < 0.4 * step) return null;
		for (let k = i - 2; k >= 0 && this.#seen[i - 1].time - this.#seen[k].time <= FLASH; k--) if (differ(this.#seen[k].picture, picture) < 0.4 * step) return null;
		return { time, sure: 1 - 0.5 ** strong, lasts: 0 };
	}

	/** Whether the picture `2 × wide` seconds ago became the newest one by going through the mean of both. */
	#lookSlow(wide) {
		const now = this.#seen.at(-1).time;
		const at = (back) => {
			const wanted = now - back * wide;
			let best = null;
			for (const one of this.#seen) if (!best || Math.abs(one.time - wanted) < Math.abs(best.time - wanted)) best = one;
			return Math.abs(best.time - wanted) < 0.1 * wide + 0.02 ? best : null;
		};
		// A picture before it began and one after it is over, each beside the ends.
		const [calmA, a, middle, b, calmB] = [2, 1.5, 1, 0.5, 0].map(at);
		if (!calmA || !calmB || !a || !b || !middle) return;
		const whole = differ(a.picture, b.picture);
		if (whole < 1.2 * LEAST) return;
		const [still, rest] = [differ(calmA.picture, a.picture), differ(b.picture, calmB.picture)];
		if (Math.max(still, rest) > 0.35 * whole) return;
		const off = unblended(a.picture, middle.picture, b.picture);
		if (off > BLEND) return;
		// At once is not slowly.
		if (this.#seen.some((one) => one.time > a.time && one.time <= b.time && one.step > 0.5 * whole)) return;
		this.#slow.push({ time: middle.time, sure: 0.9 * (1 - off / BLEND / 2) * Math.min(1, 0.4 + whole / (4 * LEAST)), lasts: b.time - a.time });
	}

	/** Those nothing can be added to any more, in their order. Looks that found the same slow change are one. */
	#hand(now) {
		const until = now - 2 * SLOW.at(-1) - 0.2;
		for (const one of this.#slow.filter(({ time }) => time <= until).sort((a, b) => b.sure - a.sure)) {
			const isNear = (other) => Math.abs(other.time - one.time) <= Math.max(0.3, one.lasts, other.lasts);
			// A faint one in the middle of a slow change is a part of that.
			this.#told = this.#told.filter((other) => other.sure >= TOLD || !isNear(other));
			if (![...this.#told, ...this.#past].some((other) => other.sure >= TOLD && isNear(other))) this.#told.push(one);
		}
		this.#slow = this.#slow.filter(({ time }) => time > until);
		const enough = (one) => one.sure >= (one.lasts ? TOLD : 1 - 0.5 ** this.#least - 1e-9);
		const out = this.#told.filter((one) => one.time <= until && enough(one)).sort((a, b) => a.time - b.time);
		this.#told = this.#told.filter(({ time }) => time > until);
		// The newest that were told stay known for the slow ones that come after them.
		this.#past = [...this.#past, ...out].slice(-4);
		return out;
	}
}
