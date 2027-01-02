// What the made-up recording shows and sounds like at each of its seconds, so that a finished film tells which part of
// it stands where: a colour in the middle of the picture, and a tone.

/** Colours that stay apart after a codec, a scale and a small screen. */
const COLOURS = [[220, 40, 40], [40, 180, 60], [50, 70, 220], [230, 200, 40], [200, 60, 200], [40, 190, 200], [235, 235, 235], [30, 30, 30]];
/** Neighbours are never alike, and eight seconds on is another order. */
const nth = (second) => (second * 3 + Math.floor(second / 8)) % COLOURS.length;
export const colourAt = (second) => COLOURS[nth(Math.floor(second))];

const TONES = 48;
export const tones = Array.from({ length: TONES }, (_, i) => 400 + 25 * i);
export const toneAt = (second) => tones[(Math.floor(second) * 7) % TONES];

/** Nobody speaks in the last 0.7 seconds of every sixth second: there the sound rests. */
export const speaksAt = (second) => !(Math.floor(second) % 6 === 5 && second % 1 > 0.3);

/** How strong a tone is in a piece of sound. */
export function strength(sound, rate, hertz) {
	const turn = 2 * Math.cos((2 * Math.PI * hertz) / rate);
	let [a, b] = [0, 0];
	for (const one of sound) [a, b] = [one + turn * a - b, a];
	return Math.sqrt(Math.max(0, a * a + b * b - turn * a * b)) / sound.length;
}
