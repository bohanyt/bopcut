// Follows a thing through the pictures of a film: where its middle is, how it has grown and turned since it was picked,
// and whether it is seen. What it looks for is how the thing looked when it was picked, so it does not slide off little by
// little. When its look changes, that later look is remembered, too, with the place it had by then.

import { halves, hold, Patch, sizeOf } from "./match.js";

/** A point is followed by what is around it: so much of the longer side of the picture, or more where that is plain. */
const AROUND = 0.09;
const WIDER = 1.6;
/** The least there must be to hold on to, in steps of light from one mean of a few points to the next: at all, and in the direction with the least. */
const PLAIN = 2;
const CORNER = 1.2;
/** So alike it is the thing; so alike it is, too, when it is where it was expected; this alike nobody looks further. */
const FOUND = 0.72;
const SEEN = 0.58;
const SURE = 0.86;
/** When it is looked for in the whole picture, no other place may be nearly as alike. */
const BETTER = 0.1;
/** Of the longer side: how far it goes from one picture to the next at most, while it is followed. */
const REACH = 0.13;
/** Less of it in the picture than this is not seen. */
const INSIDE = 0.45;
/** So many looks are remembered beside the first. */
const LOOKS = 5;
/** Less alike than this, a new look is worth remembering, when the picture before is this much more like it. */
const CHANGED = 0.93;
const NEWER = 0.03;
/** A part that changed this much more from one picture to the next than the best ones did has something in front of it. */
const COVERED = 0.12;
/** So alike the fine detail must be, of a thing that is found again or that made a jump; and of one that is seen in part. */
const DETAIL = 0.55;
const DETAIL_OF_PART = 0.7;
/** So many of the 16 parts are enough to go by, each as alike as this. */
const OPEN = 6;
const CLEAR = 0.7;
/** Pictures without anything in front before a look is remembered. */
const CALM = 5;

/** Where a thing is picked: `x`, `y` its middle in points of the picture, `width`, `height` of a box around it, or none. */
export function pick(picture, { x, y, width = 0, height = 0 }) {
	const longer = Math.max(picture.width, picture.height);
	const isBox = width > 0 && height > 0;
	const pictures = halves(picture, 7);
	let sides = isBox ? [width, height].map((side) => Math.max(6, side)) : [AROUND * longer, AROUND * longer];
	const held = () => {
		// On means of a few points: noise is no hold.
		const level = Math.max(0, Math.min(2, pictures.length - 1, Math.floor(Math.log2(Math.min(...sides) / 10))));
		const at = (place) => (place + 0.5) / 2 ** level - 0.5;
		return hold(pictures[level], at(x - sides[0] / 2), at(y - sides[1] / 2), at(x + sides[0] / 2), at(y + sides[1] / 2));
	};
	let [least, most] = held();
	for (let i = 0; !isBox && i < 2 && least < CORNER; i++) {
		const before = [least, most];
		sides = sides.map((side) => side * WIDER);
		[least, most] = held();
		// All around is as plain: the nearest is kept.
		if (i === 1 && least < CORNER && before[1] >= PLAIN) sides = sides.map((side) => side / WIDER);
	}
	if (most < PLAIN) throw Error("There is nothing to hold on to at this place: it is plain. Pick an edge or a corner, or draw a box around the thing.");
	const pose = [x, y, 1, 0];
	return { pose, sides, patch: new Patch(pictures, pose, { width: sides[0], height: sides[1], isSoft: !isBox }), isBox };
}

/**
 * The same thing in another picture, where somebody clicked on it: its pose against the one it was picked in, so that its
 * size and turn go on. Nothing when what is there looks different.
 */
export function findNear(picked, picture, { x, y }) {
	const pictures = halves(picture, 7);
	const reach = Math.max(...picked.sides);
	const tries = [];
	for (const times of [1, 1.25, 0.8, 1.5, 0.65])
		for (const { pose } of picked.patch.search(pictures, [x, y, times, 0], reach, 3)) {
			const near = picked.patch.settle(pictures, pose, { isRigid: true, rounds: 6 });
			for (const one of [near && picked.patch.settle(pictures, near), near]) if (one) tries.push({ pose: one, ...picked.patch.likeness(pictures, one) });
		}
	const best = tries.filter(({ pose, like, share }) => share >= INSIDE && like >= FOUND && Math.hypot(pose[0] - x, pose[1] - y) <= reach).sort((a, b) => b.like - a.like)[0];
	return best && picked.patch.detail(pictures, best.pose) >= DETAIL ? best.pose : null;
}

export class Follower {
	#pick;
	/** The looks that are known: the first is that of the pick. */
	#looks;
	#pose;
	#way = [0, 0];
	/** Pictures since it was seen. */
	#gone = 0;
	#turn = 0;
	#last = 0;
	/** How it looked in the picture before, and for how long nothing has been in front of it. */
	#recent = null;
	#calm = CALM;

	constructor(picked) {
		this.#pick = picked;
		this.#looks = [picked.patch];
		this.#pose = [...picked.pose];
	}

	/** Somebody else found it: it goes on from there, and what it learned on the way is forgotten. */
	put(pose) {
		this.#pose = [...pose];
		this.#way = [0, 0];
		this.#gone = 0;
		this.#looks.length = 1;
		this.#last = 0;
		this.#recent = null;
		this.#calm = 0;
	}

	/** The next picture, one way or the other in time: `{ pose, like, seen, look }`. `look` 0 is that of the pick, others were learned later. */
	next(picture) {
		const pictures = halves(picture, 7);
		const longer = Math.max(picture.width, picture.height);
		let found = this.#gone ? this.#again(pictures, longer) : this.#on(pictures, longer);
		// With its middle out of the picture there is no place to tell.
		if (found && !(found.pose[0] >= -0.5 && found.pose[1] >= -0.5 && found.pose[0] <= picture.width - 0.5 && found.pose[1] <= picture.height - 0.5)) found = null;
		if (!found) {
			this.#gone++;
			this.#recent = null;
			this.#calm = 0;
			this.#way = [0, 0];
			return { pose: this.#pose, like: 0, seen: false };
		}
		const { pose, like } = found;
		// What it did from one picture to the next it goes on doing.
		this.#way = this.#gone ? [0, 0] : [pose[0] - this.#pose[0], pose[1] - this.#pose[1]];
		this.#gone = 0;
		this.#pose = pose;
		const look = this.#last;
		this.#learn(pictures, found);
		return { pose, like, seen: true, look };
	}

	/** The middle where it is expected now. */
	#expected() {
		return [this.#pose[0] + this.#way[0], this.#pose[1] + this.#way[1], this.#pose[2], this.#pose[3]];
	}

	/** Goes on from the picture before. */
	#on(pictures, longer) {
		const start = this.#expected();
		let best = this.#best(pictures, start, [this.#last, 0]);
		if (!best || best.like < SURE) {
			// Not there at once: all looks, and all places around.
			const tries = [];
			for (let i = 0; i < this.#looks.length; i++) for (const { pose } of this.#looks[i].search(pictures, start, REACH * longer, 3)) tries.push(this.#fitted(pictures, i, pose, 1));
			tries.push(best, ...this.#looks.map((_, i) => this.#fitted(pictures, i, start)));
			best = this.#first(tries);
			// Something may hide a part of it: the others say where it is.
			best = this.#partly(pictures, best, start) ?? best;
		}
		if (!best || best.like < SEEN) return null;
		// Its size and turn don't jump, and neither does it: what does is something else that looks like it.
		const jump = Math.hypot(best.pose[0] - start[0], best.pose[1] - start[1]);
		const grown = Math.abs(Math.log(sizeOf(best.pose) / sizeOf(this.#pose)));
		if (jump > REACH * longer || grown > 0.35) return null;
		if (!best.isPartly && (jump > 0.3 * Math.max(...this.#pick.sides) * sizeOf(start) || grown > 0.12 || best.like < FOUND) && !this.#isWhole(pictures, best)) return null;
		return this.#from(pictures, best);
	}

	/** It was lost: it can be anywhere, also a little larger or smaller than it was. */
	#again(pictures, longer) {
		// Near where it was lost at first, then everywhere; and with one other size each time, since it takes a while.
		this.#turn = (this.#turn + 1) % 3;
		const { sides } = this.#pick;
		const tries = [];
		const known = this.#last && this.#looks.length > 1 ? [0, this.#last] : [0];
		for (const i of known)
			for (const times of [1, [1, 1.25, 0.8][this.#turn]]) {
				const start = [this.#pose[0], this.#pose[1], this.#pose[2] * times, this.#pose[3] * times];
				for (const { pose } of this.#looks[i].search(pictures, start, Infinity, 3)) tries.push(this.#fitted(pictures, i, pose, 1));
				if (this.#turn === 0) break;
			}
		// The likest place of all can be a wrong one: the thing itself is among the next ones then.
		const all = tries.filter((one) => one?.like >= FOUND && this.#isWhole(pictures, one));
		const best = this.#first(all);
		if (!best) return null;
		const apart = 0.5 * Math.max(...sides) * sizeOf(best.pose);
		const near = Math.hypot(best.pose[0] - this.#pose[0], best.pose[1] - this.#pose[1]) < REACH * longer * Math.min(1, this.#gone / 4);
		const other = Math.max(0, ...all.filter(({ pose }) => Math.hypot(pose[0] - best.pose[0], pose[1] - best.pose[1]) > apart).map(({ like }) => like));
		if (other > best.like - BETTER && !near) return null;
		return this.#from(pictures, best);
	}

	/** Lays a look on the picture from a place close by, as well as it goes, and says how well. */
	#fitted(pictures, i, start, rigid = 0) {
		const look = this.#looks[i];
		const near = rigid ? look.settle(pictures, start, { isRigid: true, rounds: 6 }) : start;
		const pose = near && look.settle(pictures, near);
		// A small patch may turn and grow into anything: when that is not much better, it stays as it was.
		const options = [near, pose].filter(Boolean).map((one) => ({ pose: one, i, ...look.likeness(pictures, one) }));
		if (!options.length) return null;
		const best = options.at(-1).like >= options[0].like - 0.002 ? options.at(-1) : options[0];
		return best.share >= INSIDE ? best : null;
	}

	/** Where a thing is of which only some parts are seen. Nothing when all are, or too few. */
	#partly(pictures, best, start) {
		let found = null;
		for (const [i, pose] of [[this.#last, start], ...(best ? [[best.i, best.pose]] : [])]) {
			const look = this.#looks[i];
			// Its size and turn cannot be told from a part of it: they stay.
			let at = [pose[0], pose[1], this.#pose[2], this.#pose[3]];
			let open = null;
			for (let round = 0; round < 3 && at; round++) {
				open = look.parts(pictures, at).map((like) => like > (round ? CLEAR : 0.45));
				const count = open.filter(Boolean).length;
				if (count < OPEN || count > 14) break;
				at = look.settle(pictures, at, { isRigid: true, open, from: 1 });
			}
			if (!at || open.filter(Boolean).length < OPEN || open.filter(Boolean).length > 14) continue;
			const { like } = look.likeness(pictures, at, { open });
			if (like >= SURE && look.detail(pictures, at, open) >= DETAIL_OF_PART && (!found || like > found.like)) found = { pose: at, i, like, share: 1, isPartly: true };
		}
		return found;
	}

	/** Whether it is the thing itself, down to its detail. */
	#isWhole(pictures, { i, pose }) {
		return this.#looks[i].detail(pictures, pose) >= DETAIL;
	}

	#first(tries) {
		return tries.reduce((best, one) => (one && (!best || one.like > best.like) ? one : best), null);
	}

	/** The first of some looks that fits well enough, else the one that fits best. */
	#best(pictures, start, order) {
		const tries = [];
		for (const i of new Set(order)) {
			const one = this.#fitted(pictures, i, start);
			if (one?.like >= SURE) return one;
			tries.push(one);
		}
		return this.#first(tries);
	}

	/**
	 * With a later look the place is as exact as that look was laid. Where an earlier one still fits well, it
	 * has the last word, the first of all before the others.
	 */
	#from(pictures, best) {
		this.#last = best.i;
		if (best.isPartly) return best;
		for (let i = 0; i < best.i; i++) {
			const one = this.#fitted(pictures, i, best.pose);
			if (!one || one.like < Math.max(SURE, best.like - 0.06)) continue;
			this.#last = i;
			return one;
		}
		return best;
	}

	/**
	 * When it looks different by now, this look is remembered: not when the picture is only full of noise, for then the one
	 * before is no more like it, and not when something stands in front of a part of it.
	 */
	#learn(pictures, { pose, like, isPartly }) {
		const [width, height] = this.#pick.sides;
		const now = new Patch(pictures, pose, { width, height, isSoft: !this.#pick.isBox });
		const recent = this.#recent;
		this.#recent = now;
		if (like >= CHANGED) {
			this.#calm++;
			return;
		}
		const parts = recent ? recent.parts(pictures, pose).sort((a, b) => a - b) : null;
		if (isPartly || !parts || parts[0] < parts[12] - COVERED) {
			this.#calm = 0;
			return;
		}
		if (++this.#calm < CALM || recent.likeness(pictures, pose).like < like + NEWER || now.likeness(pictures, pose).share < 0.95) return;
		if (this.#looks.length > LOOKS) this.#looks.splice(1, 1);
		this.#looks.push(now);
		this.#last = this.#looks.length - 1;
	}
}

/** From how alike it is to how sure that is, 0 to 1. */
export const sureOf = (like) => Math.max(0, Math.min(1, (like - 0.45) / 0.45));
