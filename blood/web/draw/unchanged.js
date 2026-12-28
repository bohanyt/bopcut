// Remembers the last frame, to skip one that would look the same: most frames only tell the page
// that nothing moves, or that the pointer did.
const PLANES = ["quads", "strokes", "images", "clips", "runBytes", "text"];

export class LastFrame {
	#seen = "";
	#planes = PLANES.map(() => ({ bytes: new Uint8Array(0), length: -1 }));

	/** Draw the next frame, whatever it is. */
	forget() {
		this.#seen = "";
	}

	/** Whether `frame` looks like the one before. Remembers it. */
	same(frame, ...rest) {
		// The host draws the caret and marks of the field in focus itself, and leaves out a ring.
		const focus = frame.controls.find((control) => control.id === frame.focus);
		const seen = [
			frame.focus,
			frame.pointerFocus,
			focus?.role,
			focus?.rect,
			...rest,
		].join();
		let same = seen === this.#seen;
		this.#seen = seen;
		PLANES.forEach((name, i) => {
			if (!equals(this.#planes[i], frame[name])) {
				same = false;
				this.#planes[i] = keep(this.#planes[i], frame[name]);
			}
		});
		return same;
	}
}

function equals({ bytes, length }, next) {
	if (length !== next.length) return false;
	// Four bytes at a time: the planes begin on multiples of 16.
	const words = length >> 2;
	const a = new Uint32Array(bytes.buffer, 0, words);
	const b = new Uint32Array(next.buffer, next.byteOffset, words);
	for (let i = 0; i < words; i++) if (a[i] !== b[i]) return false;
	for (let i = words * 4; i < length; i++)
		if (bytes[i] !== next[i]) return false;
	return true;
}

function keep({ bytes }, next) {
	const room =
		bytes.length < next.length
			? new Uint8Array(Math.ceil(next.length / 1024) * 2048)
			: bytes;
	room.set(next);
	return { bytes: room, length: next.length };
}
