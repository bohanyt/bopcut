// The sources of a frame that shows soon: what `Join` asks for, answered without touching what shows now. What is new in
// that frame is painted or opened, one thing for each look at it; for all the rest something as large stands in, since
// only what the drawer will need is asked with it (`lacks` in web/gpu/drawer.js).

/** Nothing to draw, but as large as what it stands for. */
const standIn = (width, height, size) => ({ image: { width: Math.max(1, width ?? 16), height: Math.max(1, height ?? 16), isStandIn: true }, slot: null, version: 0, size });
const STAND = standIn(16, 16);

export class Soon {
	/** Something was made in this look: the rest has to wait for the next one. */
	did = false;
	/** What that was, in words. */
	what = "";
	/** Something is on its way, and the frame has to be looked at again when it has come. */
	isComing = false;
	/** What says by itself when to look again: functions that answer true. */
	waits = [];
	/** Something stood in, in place of a picture. */
	stood = false;
	#of;
	#said = new Map();
	#plan = null;
	#early = 0;
	#isSolid;

	constructor(sources, isSolid) {
		this.#of = sources;
		this.#isSolid = isSolid;
		for (const name of ["begin", "layer", "cutout", "plate", "picture", "space", "hasLetters"]) this[name] = this[name].bind(this);
	}

	/**
	 * Before a look at a frame: `said` is its `castOf`, `plan` has `fresh`, the words of what is new in it, `isNear`, whether
	 * its files may be opened, `works`, what was begun for it, and `isBehind(words)`, whether a plan before it makes these. `early`: ticks its clips may have run by then.
	 */
	look(said, plan, early) {
		[this.#said, this.#plan, this.#early] = [said, plan, early];
		this.did = this.isComing = this.stood = false;
		this.waits = [];
	}

	begin() {}

	/** Whether something of the reader is new in this frame. */
	isNew(read) {
		return this.#plan.fresh.has(this.#said.get(read));
	}

	#stand(width, height, size) {
		this.stood = true;
		return standIn(width, height, size);
	}

	/** What a painter or a reader answered: undefined where nothing has to be made or its turn is later, null while it is on its way. */
	#orStand(source, read) {
		if (source === null) this.isComing = true;
		return source ?? this.#stand(read?.width, read?.height, read?.source === "text" ? [100, 50] : undefined);
	}

	#painted(painter, source, read) {
		const before = painter.painted;
		const made = source(!this.did);
		if (painter.painted !== before) [this.did, this.what] = [true, read.source];
		return this.#orStand(made, read);
	}

	/** One step of who draws 3D; `make(work)` answers "more", "waits" or "done". */
	#step(read, make) {
		if (this.did) return;
		const name = this.#said.get(read);
		const { works } = this.#plan;
		if (!works.has(name)) works.set(name, { isBehind: this.#plan.isBehind });
		const work = works.get(name);
		const said = make(work);
		if (said === "more") [this.did, this.what] = [true, `3D ${work.said ?? ""}`];
		if (said !== "waits") return;
		this.isComing = true;
		if (work.isReady) this.waits.push(work.isReady);
	}

	layer(read, frame) {
		const { texts, graphics, emoji, pictures, videos, threeD, scale } = this.#of;
		const isNew = this.isNew(read);
		// Also of one that shows already: the shape of a mask would be drawn in another font, and stay like that.
		if (this.#plan.isNear && !this.#of.hasLetters(read)) return this.#orStand(null, read);
		if (this.#isSolid(read)) {
			if (isNew && threeD?.soonLayer) this.#step(read, (work) => threeD.soonLayer(read, frame, scale, work));
			return this.#stand(frame?.width, frame?.height);
		}
		if (!isNew || !this.#plan.isNear) return this.#orStand(undefined, read);
		switch (read.source) {
			case "text":
				return this.#painted(texts, (may) => texts.early(read, frame, scale, may), read);
			case "graphic":
				return this.#painted(graphics, (may) => graphics.early(read, frame, scale, may), read);
			case "video":
				return this.#orStand(videos.early(read.clip, read.name, (read.time ?? 0) - this.#early), read);
			case "image":
				return this.#orStand(pictures.early("media", read.name, read.seconds), read);
			case "sticker":
				if (emoji.draws(read.name)) return this.#painted(emoji, (may) => emoji.early(read, scale, may), read);
				return this.#orStand(pictures.early("sticker", read.name, read.seconds), read);
			default:
				return null;
		}
	}

	/** What is in a compound clip is got ready while the letters of its masks are on their way. */
	hasLetters(read) {
		if (this.#plan.isNear && !this.#of.hasLetters(read)) this.isComing = true;
		return true;
	}

	cutout(read, settings, source) {
		const name = settings.get("mask", null);
		if (!name) return { source, mask: null };
		// Of a video and its cutout the drawer gets pictures of their own, which are not there before both are.
		if (settings.get("time", null) !== null) return { source: source && this.#stand(read.width, read.height), mask: STAND };
		const mask = this.isNew(read) && this.#plan.isNear ? this.#of.pictures.early("media", name, null) : undefined;
		if (mask === null) this.isComing = true;
		return { source, mask: mask ?? STAND };
	}

	plate(name) {
		const plate = this.#plan.isNear ? this.#of.pictures.early("media", name, null) : undefined;
		if (plate === null) this.isComing = true;
		return plate ?? STAND;
	}

	picture(read) {
		if (!this.#plan.isNear) return this.#stand();
		if (read.kind === "video") return this.#orStand(this.#of.videos.early("background", read.name, (read.time ?? 0) - this.#early));
		return this.#orStand(this.#of.pictures.early("media", read.name, null));
	}

	space(frame, layer) {
		const { threeD, scale } = this.#of;
		const read = layer ?? frame;
		if (threeD?.soonSpace && this.isNew(read)) this.#step(read, (work) => threeD.soonSpace(frame, layer, scale, work, this.#plan.isNear));
		return this.#stand(frame.width, frame.height);
	}

	/**
	 * Whether the drawer has the pipelines for what lies on a model in a 3D space, its effects and masks. They are made beside
	 * the page when it has not.
	 */
	effects(read, frame, scale) {
		const { player } = this.#of;
		const isHere = this.#of.hasLetters(read);
		const layer = isHere && player?.soonOne({ ...read, width: frame.width, height: frame.height, motion: [] }, frame);
		const lacks = layer && player.drawer.lacksFlat(layer, frame.width, frame.height, scale);
		if (lacks) player.drawer.ready(lacks.pipelines);
		if (isHere && !lacks?.pipelines.size) return true;
		this.isComing = true;
		return false;
	}

	/**
	 * The picture of a flat clip that stands in a 3D space soon, as `flat` of the player answers it: null while it is on
	 * its way, undefined when it has to wait until it shows.
	 */
	flat(read, frame, scale, keep) {
		const { player } = this.#of;
		if (!player || this.did) return null;
		this.stood = false;
		const layer = player.soonOne(read, frame);
		if (this.did || this.isComing) return null;
		if (!layer || this.stood) return undefined;
		const { drawer } = player;
		const lacks = drawer.lacksFlat(layer, frame.width, frame.height, scale);
		if (!lacks) return undefined;
		drawer.ready(lacks.pipelines);
		if (lacks.pipelines.size) {
			this.isComing = true;
			return null;
		}
		if (lacks.pictures.length && drawer.send(lacks.pictures[0]) !== "full") {
			[this.did, this.what] = [true, "picture of a space"];
			return null;
		}
		return drawer.flat(layer, frame.width, frame.height, scale, keep) ?? undefined;
	}
}
