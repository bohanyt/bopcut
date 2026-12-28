// What the errors may be at most, in points of the made-up films.
export const LIMITS = {
	follow: ({ worst, partly, size, turn, missed, wrong }) => worst[0] < 0.5 && partly[0] < 2 && size[0] < 0.03 && turn[0] < 1.5 && missed.length <= 1 && wrong.length === 0,
	shake: ({ place, turn, scale, way, sure }) => place[0] < 0.2 && turn[0] < 0.05 && scale[0] < 0.001 && way[0] < 1.5 && sure > 0.5,
	/** In a file the picture is squeezed: every edge is a little off. */
	shakeFile: ({ place, turn, scale, way, sure }) => place[0] < 0.3 && turn[0] < 0.06 && scale[0] < 0.0015 && way[0] < 4 && sure > 0.5,
};
