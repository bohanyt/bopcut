// What a microphone hears, judged while it is open, and a take, judged when it is done. Levels are decibels below the
// loudest a file can hold, for each fiftieth of a second.

export const STEPS = 50;
/** Nothing at all, or the last bit flickering: the microphone is muted. */
const NOTHING = 1;
/** A voice near a microphone is louder than this, and this much louder than the room. */
export const VOICE = -45;
const ABOVE_ROOM = 10;
/** It is a voice when it was there for so many steps of the last second. A knock is over sooner. */
const SPOKEN = 13;
/** So many samples in a row at the top are a broken wave. */
const FLAT = 3;
const TOP = 32700;
/** Seconds: how long nothing has to come before it says so, and that after a voice; how long "too loud" stays. */
const MUTED = 3;
const MUTED_LATER = 6;
const SHOWN = 2;

const db = (mean) => (mean > 0 ? 10 * Math.log10(mean) - 20 * Math.log10(32768) : -100);

/** Cuts samples into steps, and calls `step({ level, top, broken })` for each that is full. */
class Steps {
	constructor(rate, step) {
		this.size = Math.round(rate / STEPS);
		this.step = step;
		[this.count, this.sum, this.top, this.flat, this.broken] = [0, 0, 0, 0, false];
	}

	add(samples) {
		for (let i = 0; i < samples.length; i++) {
			const x = Math.abs(samples[i]);
			this.sum += x * x;
			if (x > this.top) this.top = x;
			this.flat = x >= TOP ? this.flat + 1 : 0;
			if (this.flat >= FLAT) this.broken = true;
			if (++this.count === this.size) {
				this.step({ level: db(this.sum / this.size), top: this.top, broken: this.broken });
				[this.count, this.sum, this.top, this.broken] = [0, 0, 0, false];
			}
		}
	}
}

/** Takes samples with `add`, and tells the level of each step. */
export const levelsOf = (rate, told) => new Steps(rate, ({ level }) => told(level));

/** The level that so large a part of them stays under. */
const share = (levels, part) => {
	const sorted = Float32Array.from(levels).sort();
	return sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * part))] ?? -100;
};

/** Tells while a microphone is open: `told` is "listening", "quiet", "good", "silent" or "loud". */
export class Listener {
	#recent = [];
	#room = [];
	#nothing = 0;
	#steps = 0;
	#brokenAt = -Infinity;
	#heard = false;

	constructor(rate) {
		this.cut = new Steps(rate, (one) => this.#hear(one));
	}

	add(samples) {
		this.cut.add(samples);
		return this.told;
	}

	#hear({ level, top, broken }) {
		this.#steps++;
		this.#nothing = top <= NOTHING ? this.#nothing + 1 : 0;
		if (broken) this.#brokenAt = this.#steps;
		this.#room.push(level);
		if (this.#room.length > 10 * STEPS) this.#room.shift();
		this.#recent.push(level);
		if (this.#recent.length > STEPS) this.#recent.shift();
		// Someone who speaks from the first moment on leaves no quiet room to compare with: the level alone counts then.
		const room = Math.min(share(this.#room, 0.1), VOICE - ABOVE_ROOM + 5);
		const voiced = this.#recent.filter((one) => one > VOICE && one > room + ABOVE_ROOM).length;
		if (voiced >= SPOKEN) this.#heard = true;
	}

	get told() {
		const wait = this.#heard ? MUTED_LATER : MUTED;
		if (this.#nothing >= wait * STEPS) return "silent";
		if (this.#steps - this.#brokenAt < SHOWN * STEPS) return "loud";
		if (this.#heard) return "good";
		return this.#steps < MUTED * STEPS ? "listening" : "quiet";
	}
}

/** Seconds of nothing but exact zeros: of a microphone that never gave anything, and of one that did. */
const DEAD = 1.5;
const DEAD_LATER = 3;
/** One that shuts itself off between words gives shorter ones, and comes back by itself. */
const SHUTS = 0.3;

/**
 * Tells of a microphone that is open and lives, and gives nothing, as the browser has one sometimes: after the computer
 * slept, or from its first moment on. Opened again it hears.
 */
export class Pulse {
	#rate;
	#zeros = 0;
	#shuts = false;
	/** Whether anything came at all. */
	isAlive = false;

	constructor(rate) {
		this.#rate = rate;
	}

	/** Takes a piece (microphone.js). Answers whether it is such a microphone. */
	isDead({ samples, zeros = 0 }) {
		if (zeros < samples.length) {
			if (this.isAlive && this.#zeros >= SHUTS * this.#rate) this.#shuts = true;
			this.isAlive = true;
		}
		this.#zeros = zeros;
		return !this.#shuts && zeros >= (this.isAlive ? DEAD_LATER : DEAD) * this.#rate;
	}
}

/** A silence inside a take this long is offered to be cut, down to what stays (`blood/sound/takes.blood` does the same). */
const LONG = 0.6;
const LEAVE = 0.3;
/** As many steps as a short word has. */
const WORD = 10;

/** The level between the room and the voice. Null where the room is nearly as loud, and nobody can tell them apart. */
export function lineBetween(levels) {
	const [room, voice] = [Math.max(share(levels, 0.1), -70), share(levels, 0.95)];
	return voice - room >= 12 ? Math.min(voice - 10, room + (voice - room) * 0.35) : null;
}

/**
 * A whole take: `{ problem, pauses, saves }`. `problem` is "" or a word of the panel. `pauses` are `[from, to]` in
 * seconds; `saves` is how much shorter the take gets without the long ones inside it and the one after the last word.
 */
export function judge(samples, rate, lost = 0) {
	const levels = [];
	let broken = 0;
	const cut = new Steps(rate, (one) => {
		levels.push(one.level);
		if (one.broken) broken++;
	});
	for (const some of samples) cut.add(some);
	// One word after a long wait is a small part of the take, and no silence.
	const voice = share(levels, Math.max(0.95, 1 - WORD / levels.length));
	const problem = () => {
		if (voice < -60) return "take-silent";
		if (broken >= 3 && broken > levels.length * 0.005) return "take-loud";
		if (lost > 0.1 * rate) return "take-gaps";
		return voice < -42 ? "take-quiet" : "";
	};
	const pauses = [];
	const line = lineBetween(levels);
	if (line !== null) {
		let from = 0;
		for (let i = 0; i <= levels.length; i++) {
			if (i < levels.length && levels[i] <= line) continue;
			if (i - from >= 0.1 * STEPS) pauses.push([from / STEPS, i / STEPS]);
			from = i + 1;
		}
	}
	const end = levels.length / STEPS;
	const long = pauses.filter(([from, to]) => to - from >= LONG && from > 0);
	return { problem: problem(), pauses, saves: Math.round(long.reduce((sum, [from, to]) => sum + to - from - (to < end ? LEAVE : LEAVE / 2), 0) * 10) / 10 };
}
