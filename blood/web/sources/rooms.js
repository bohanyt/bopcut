// The rooms in the memory of a film's module that its frames and sounds are written into.

/** A second, in the ticks of the timeline. */
const SECOND = 120000;

/** The room of a film that was filled last: another one has to ask for a copy of its own. */
const lastRoom = new WeakMap();

/** Fills `room` from the film. True when it holds something new, false when what it had, null without a scene. */
export function filled(film, room, ask) {
	const last = lastRoom.get(film) ?? {};
	const kind = ask.kind;
	if (last[kind] !== room) film.again?.();
	lastRoom.set(film, { ...last, [kind]: room });
	return room.fill(ask);
}

/** The film counts anew: no room has what it wrote last. */
export const emptied = (film) => lastRoom.delete(film);

export const framesAt = (film, ticks) => Object.assign((at, cells) => film.frame(ticks, at, cells), { kind: "frame" });

/** A second that can be shown: what is no number, or before the start, is the start. */
export const momentOf = (seconds) => (Number.isFinite(seconds) ? Math.max(0, seconds) : 0);

/**
 * The time of the film's frame that shows at a second, in ticks: an export and the preview show the same ones. At the
 * very end the last picture stays; further on there is nothing.
 */
export function tickOf(film, seconds) {
	const fps = film.fps || 30;
	const frame = Math.floor(momentOf(seconds) * fps + 1e-4);
	const count = Math.ceil(film.seconds * fps - 1e-4);
	return Math.round(((count > 0 && frame === count ? count - 1 : frame) * SECOND) / fps);
}
