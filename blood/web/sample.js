// The made-up videos of the timeline the editor starts with (`Timeline.sample`, which plays files 1
// to 4). They go away together with it.
import { media, smallPicture } from "./media.js";

const SAMPLES = [
	["opening.webm", 7000, 210],
	["stream.webm", 8200, 20],
	["boss.webm", 6500, 280],
	["reaction.webm", 9000, 120],
];
const PICTURES = 8;

/** Adds the files and answers what the interface has to know of each. */
export const addSamples = () =>
	SAMPLES.map(([name, length, hue]) => madeUp(name, length, hue));

/** The colour drifts and a bar runs over the picture. */
function madeUp(name, length, hue) {
	const paint = (ink, w, h, ms) => {
		const part = ms / length;
		ink.fillStyle = `hsl(${hue + 60 * part} 65% 45%)`;
		ink.fillRect(0, 0, w, h);
		ink.fillStyle = "#fff";
		ink.fillRect(w * 0.9 * part, h * 0.4, w * 0.1, h * 0.2);
	};
	const small = Array.from({ length: PICTURES }, (_, i) =>
		smallPicture((ink, w, h) =>
			paint(ink, w, h, ((i + 0.5) * length) / PICTURES),
		),
	);
	return media.add(name, length, small, { paint });
}
