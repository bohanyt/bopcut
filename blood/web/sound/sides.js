// What a sound of many channels is on two sides, as a browser plays one on two loudspeakers: a voice in the middle and what
// comes from behind are heard on both, 3 dB down. The deep channel is left out.

const HALF = Math.SQRT1_2;
const [LEFT, RIGHT, MIDDLE, DEEP, NEAR_LEFT, NEAR_RIGHT, BEHIND] = [[1, 0], [0, 1], [HALF, HALF], [0, 0], [HALF, 0], [0, HALF], [0.5, 0.5]];
/** By how many channels there are, in the order decoders give them. */
const PLACES = {
	3: [LEFT, RIGHT, MIDDLE],
	4: [LEFT, RIGHT, NEAR_LEFT, NEAR_RIGHT],
	5: [LEFT, RIGHT, MIDDLE, NEAR_LEFT, NEAR_RIGHT],
	6: [LEFT, RIGHT, MIDDLE, DEEP, NEAR_LEFT, NEAR_RIGHT],
	7: [LEFT, RIGHT, MIDDLE, DEEP, BEHIND, NEAR_LEFT, NEAR_RIGHT],
	8: [LEFT, RIGHT, MIDDLE, DEEP, NEAR_LEFT, NEAR_RIGHT, NEAR_LEFT, NEAR_RIGHT],
};

/** How much of each channel goes to the left and to the right, as `[left, right]`. One channel is heard on both sides alike. */
export const sidesOf = (channels) => (channels === 1 ? [[1, 1]] : (PLACES[channels] ?? [LEFT, RIGHT]));
