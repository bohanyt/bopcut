// Follows a face by its nose. The nose alone is lost behind a hand, and at a cut something else can look like it: so the
// face around it is remembered as it was at the pick, too. Where that is no longer like itself, it is looked for in the
// whole picture, and while it is nowhere the answer is that it isn't seen.

import { Follower } from "./follow.js";
import { halves, Patch, sizeOf } from "./match.js";

/** The face is so many times as wide and as high as what is remembered around the nose. */
const FACE = 2.5;
/** So alike, from -1 to 1, a face is itself; and so alike it is while the nose is still seen on it. */
const ALIKE = 0.58;
const ALIKE_BY_NOSE = 0.45;
/** A nose this much like the picked one needs no look at the face. */
const SURE = 0.75;
/** Elsewhere the face has to be this much more like itself than where it was, and the nose there as alike as this. */
const BETTER = 0.15;
const NOSE = 0.45;
/** So alike the fine detail is: large patches of light and dark that suit a face are on many a wall. The second is for where the nose is still seen. */
const DETAIL = 0.5;
const DETAIL_BY_NOSE = 0.3;
/** While it is lost, the whole picture is searched every so many looks. */
const EVERY = 3;
/** Of the longer side: how far from its last place the face is looked for first. */
const REACH = 0.13;
/** Less of the face in the picture than this is not seen. */
const INSIDE = 0.45;
/** How much larger or smaller than at the pick a face can be. */
const GROWN = 1.6;

export class FaceFollower {
	#nose;
	#own;
	#side;
	#face;
	#pose;
	/** Looks since it was seen. */
	#gone = 0;

	/** `picked` is from `pick`, `picture` the one it was picked in. */
	constructor(picked, picture) {
		this.#nose = new Follower(picked);
		this.#own = picked.patch;
		this.#side = Math.max(...picked.sides);
		const [width, height] = picked.sides.map((side) => side * FACE);
		this.#face = new Patch(halves(picture, 7), picked.pose, { width, height, isSoft: true });
		this.#pose = [...picked.pose];
	}

	/** The next picture, one way or the other in time: `{ pose, like, seen }`, where the pose is that of the nose. */
	next(picture) {
		const nose = this.#gone ? null : this.#nose.next(picture);
		// Looks that were learned on the way can be those of a hand: only the picked one is enough by itself.
		if (nose?.seen && nose.look === 0 && nose.like >= SURE) return this.#at(nose.pose, nose.like);
		const pictures = halves(picture, 7);
		if (nose?.seen) {
			const face = this.#laid(pictures, nose.pose);
			if (face?.like >= ALIKE_BY_NOSE && this.#face.detail(pictures, face.pose) >= DETAIL_BY_NOSE) return this.#at(nose.pose, Math.max(nose.like, face.like));
		}
		const near = this.#best(pictures, this.#pose, REACH * Math.max(picture.width, picture.height), [1]);
		if (near?.like >= ALIKE && this.#face.detail(pictures, near.pose) >= DETAIL) return this.#found(pictures, near, picture);
		if (this.#gone++ % EVERY === 0) {
			// What is more alike than that near its last place has shown by its detail that it is something else.
			const least = near && near.like < ALIKE ? Math.max(ALIKE, near.like + BETTER) : ALIKE;
			const other = this.#best(pictures, this.#pose, Infinity, [1, 1.25, 0.8], least);
			if (other) return this.#found(pictures, other, picture);
		}
		return { pose: this.#pose, like: 0, seen: false };
	}

	#at(pose, like) {
		this.#gone = 0;
		this.#pose = pose;
		return { pose, like, seen: true };
	}

	/** The nose is taken up again where the face is, as exactly as it can be seen there. */
	#found(pictures, { pose, like, nose }, picture) {
		const at = (nose ?? this.#noseOn(pictures, pose)).pose;
		if (!(at[0] >= -0.5 && at[1] >= -0.5 && at[0] <= picture.width - 0.5 && at[1] <= picture.height - 0.5)) {
			this.#gone++;
			return { pose: this.#pose, like: 0, seen: false };
		}
		this.#nose.put(at);
		return this.#at(at, like);
	}

	/** The place most like the face within `reach` of a pose. With `least`, only one that alike, down to its detail, and with the nose on it. */
	#best(pictures, pose, reach, sizes, least = null) {
		const tries = [this.#laid(pictures, pose)];
		for (const times of sizes) for (const one of this.#face.search(pictures, [pose[0], pose[1], pose[2] * times, pose[3] * times], reach, 3)) tries.push(this.#laid(pictures, one.pose));
		const all = tries.filter(Boolean).sort((a, b) => b.like - a.like);
		if (least === null) return all[0] ?? null;
		for (const one of all) {
			if (one.like < least) return null;
			if (this.#face.detail(pictures, one.pose) < DETAIL) continue;
			const nose = this.#noseOn(pictures, one.pose);
			if (nose.like >= NOSE) return { ...one, nose };
		}
		return null;
	}

	/** The face laid on the picture from close by: where, and how alike it is there. */
	#laid(pictures, start) {
		const face = this.#face;
		const near = face.settle(pictures, start, { isRigid: true, rounds: 6 });
		const options = [start, near, near && face.settle(pictures, near)].filter((pose) => pose && sizeOf(pose) < GROWN && sizeOf(pose) > 1 / GROWN).map((pose) => ({ pose, ...face.likeness(pictures, pose) }));
		const best = options.filter(({ share }) => share >= INSIDE).reduce((one, other) => (one && one.like >= other.like ? one : other), null);
		return best;
	}

	/** The nose on a face that lies at a pose: it turns a little aside of the middle when the head turns. */
	#noseOn(pictures, pose) {
		const at = this.#own.settle(pictures, pose, { isRigid: true, rounds: 6 });
		const there = { pose, like: this.#own.likeness(pictures, pose).like };
		if (!at || Math.hypot(at[0] - pose[0], at[1] - pose[1]) > 0.6 * this.#side * sizeOf(pose)) return there;
		const own = this.#own.likeness(pictures, at).like;
		return own > there.like ? { pose: at, like: own } : there;
	}
}
