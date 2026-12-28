// The loudest moment of every few milliseconds of a sound: what a drawing of it is made of.

/** So many tops a second. */
export const TOPS = 200;

/** Takes the samples of a sound in their order, and gives the tops from 0 to 255. */
export class Tops {
	#tops = [];
	/** The top that is being looked for now: the ones before it are done. */
	#now = 0;
	#gone = 0;

	/** `channels` are arrays of samples, `rate` a second, and the first is heard at `time`, in seconds. */
	add(channels, time, rate) {
		const first = Math.round(time * rate);
		const { length } = channels[0];
		for (let i = Math.max(0, -first); i < length; ) {
			const at = Math.floor(((first + i) * TOPS) / rate);
			const end = Math.max(i + 1, Math.min(length, Math.ceil(((at + 1) * rate) / TOPS) - first));
			while (this.#tops.length <= at - this.#gone) this.#tops.push(0);
			let top = this.#tops[at - this.#gone] ?? 0;
			for (const channel of channels)
				for (let k = i; k < end; k++) {
					const loud = Math.abs(channel[k]);
					if (loud > top) top = loud;
				}
			if (at >= this.#gone) this.#tops[at - this.#gone] = top;
			this.#now = Math.max(this.#now, at);
			i = end;
		}
	}

	/** The tops that are done since the last time, or with `all` the last one too. */
	take(all = false) {
		const done = this.#tops.splice(0, all ? this.#tops.length : Math.max(0, this.#now - this.#gone));
		this.#gone += done.length;
		return Uint8Array.from(done, (top) => Math.min(255, Math.round(top * 255)));
	}
}
