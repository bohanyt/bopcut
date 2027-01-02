// Keeps a paused film with a playhead that moves faster than its pictures are drawn. Of all the moments that are asked for
// one after another only the newest is drawn: when the screen has its next frame, and the card is done with the picture before.

/** A picture that takes longer than so many milliseconds, until the card has drawn it, is slow: a held key asks for the next one sooner. */
const SLOW = 40;
/** Work of more milliseconds than this comes after the frame of the screen: the time and the playhead in it do not wait for the picture. */
const QUICK = 8;
/** A card that does not say that it is done is not waited for any longer, in milliseconds. */
const LONGEST = 1000;

export class Chase {
	#draw;
	#queue;
	#frame = 0;
	#task = 0;
	/** Something was asked for that is not begun. */
	#wants = false;
	/** The picture the card is at. */
	#busy = null;
	/** How long the page worked on the last picture, and how long the last whole one took with the card. */
	#took = 0;
	#whole = 0;

	/** `draw()` draws what is newest and answers "whole", "brief" when it left something out, or nothing when there was nothing to draw. `queue()` is that of the card. */
	constructor({ draw, queue }) {
		[this.#draw, this.#queue] = [draw, queue];
	}

	/** Whether whole pictures take so long that those on the way should be brief. */
	get isSlow() {
		return this.#whole > SLOW;
	}

	/** For the checks. */
	get state() {
		return { wants: this.#wants, isBusy: !!this.#busy, hasFrame: !!this.#frame, hasTask: !!this.#task, whole: this.#whole };
	}

	ask() {
		this.#wants = true;
		if (!this.#busy) this.#next();
	}

	/** What was asked for is not wanted any more. */
	forget() {
		this.#wants = false;
		cancelAnimationFrame(this.#frame);
		clearTimeout(this.#task);
		this.#frame = this.#task = 0;
	}

	/** Another card draws from now on, and nobody knows how fast. */
	anew() {
		this.#busy = null;
		this.#whole = 0;
		if (this.#wants) this.#next();
	}

	close() {
		this.forget();
		this.#busy = null;
	}

	#next() {
		if (this.#frame || this.#task) return;
		this.#frame = requestAnimationFrame(() => {
			this.#frame = 0;
			if (this.#took < QUICK) return this.#go();
			this.#task = setTimeout(() => {
				this.#task = 0;
				this.#go();
			}, 0);
		});
	}

	#go() {
		this.#wants = false;
		const began = performance.now();
		const drawn = this.#draw();
		if (!drawn) return;
		this.#took = performance.now() - began;
		const mine = (this.#busy = {});
		const done = () => {
			if (this.#busy !== mine) return;
			clearTimeout(longest);
			this.#busy = null;
			if (drawn === "whole") this.#whole = performance.now() - began;
			if (this.#wants) this.#next();
		};
		const longest = setTimeout(done, LONGEST);
		try {
			this.#queue().onSubmittedWorkDone().then(done, done);
		} catch {
			// This browser does not tell it.
			done();
		}
	}
}
