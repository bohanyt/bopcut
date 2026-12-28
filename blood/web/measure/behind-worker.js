// The worker of `findBehind`: reads pictures of a file as they are seen, and makes the one of what is behind.

import { Film } from "../cutout/film.js";
import { Behind, momentsIn, plateSize } from "./behind.js";

self.onmessage = async ({ data: { address, reader, wishes } }) => {
	let film = null;
	try {
		film = await Film.open(await import(reader), address);
		const [width, height] = plateSize(film.width, film.height);
		const ink = new OffscreenCanvas(width, height).getContext("2d", { willReadFrequently: true, alpha: false });
		const behind = new Behind(width, height);
		const moments = momentsIn(wishes, film);
		for (const [i, { time, isOwn }] of moments.entries()) {
			const frame = await film.at(time);
			frame.draw(ink, { left: 0, top: 0, width: film.width, height: film.height }, width, height);
			frame.close();
			behind.add(ink.getImageData(0, 0, width, height).data, isOwn);
			postMessage({ share: (0.9 * (i + 1)) / moments.length });
		}
		const { data, isSteady } = behind.made();
		ink.putImageData(new ImageData(data, width, height), 0, 0);
		const picture = await ink.canvas.convertToBlob({ type: "image/png" });
		postMessage({ share: 1 });
		postMessage({ answer: { picture, isSteady } });
	} catch (error) {
		postMessage({ error: error.message });
	} finally {
		film?.close();
	}
};
