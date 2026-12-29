// What the errors may be at most, in points of the made-up films.
export const LIMITS = {
	/** What looks different in the end than at the pick has no true middle any more: a look is laid on the one before. */
	follow: ({ worst, partly, size, turn, missed, wrong }, name) => worst[0] < (/look changes/.test(name) ? 3.5 : 0.5) && partly[0] < 3 && size[0] < 0.03 && turn[0] < 2 && missed.length <= 1 && wrong.length === 0,
	/** The nose of a face that talks, turns and comes nearer. Three looks may pass before it is found again. */
	face: ({ worst, mean, partly, missed, wrong }) => worst[0] < 3 && mean < 1 && partly[0] < 6 && missed.length <= 3 && wrong.length === 0,
	shake: ({ place, turn, scale, way, sure }) => place[0] < 0.2 && turn[0] < 0.05 && scale[0] < 0.001 && way[0] < 1.5 && sure > 0.5,
	/** In a file the picture is squeezed: every edge is a little off. */
	shakeFile: ({ place, turn, scale, way, sure }) => place[0] < 0.3 && turn[0] < 0.06 && scale[0] < 0.0015 && way[0] < 4 && sure > 0.5,
	/** In steps of light, of 255. Somebody who is left in it is 40 of them or more in his fields. */
	behind: ({ mean, worst }) => mean < 3 && worst < 6,
	/** Half of it at least is gone with `light`, nearly all with the others; the frame stays full, and a swing stays one. */
	steady: ({ before, all, left, zoom, past, went, meant }, name, strength) => left < Math.max(0.2, before * (strength === "light" ? 0.5 : 0.12)) && all < Math.max(0.2, before * 0.5) && zoom < { light: 1.1, medium: 1.16, strong: 1.28 }[strength] && past < 0.05 && Math.abs(went - meant) < 40,
};
