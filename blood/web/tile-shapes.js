// The shapes on their tiles in the bin, painted by what paints them in the film (sources/graphics.js). That needs no
// graphics card, so they are there in every browser and at once.
import { wake } from "./bridge.js";

let graphics = null;
let coming = null;

/** Paints a shape in the middle of a canvas, no larger than it: `{ kind, width, height, settings, seconds, duration }`. False until it can. */
export function paintShape(canvas, { kind, width, height, settings, seconds, duration }) {
	if (!graphics) {
		coming ??= import("./sources/graphics.js").then(
			({ Graphics }) => {
				graphics = new Graphics({ changed: wake });
				wake();
			},
			(error) => {
				console.info(`No shapes on the tiles: ${error.message}`);
				setTimeout(() => {
					coming = null;
					wake();
				}, 2000);
			},
		);
		return false;
	}
	const layer = { name: kind, width, height, seconds, duration, settings: { get: (name, rest) => settings[name] ?? rest } };
	const { image, size } = graphics.source(layer, null, 2) ?? {};
	const ink = canvas.getContext("2d");
	ink.clearRect(0, 0, canvas.width, canvas.height);
	// The picture of an icon may still be on its way.
	if (!image) return !graphics.waiting;
	const times = Math.min(2, canvas.width / width, canvas.height / height);
	const [wide, high] = size.map((side) => side * times);
	ink.drawImage(image, (canvas.width - wide) / 2, (canvas.height - high) / 2, wide, high);
	return true;
}
