// Packs the pictures of a GIF beside the page: one message a picture, one answer each, in order.

import { Gif } from "./gif-write.js";

let gif = null;
let pen = null;

/** The pixels of a picture that was handed over, and it is let go. */
function pixelsOf(image) {
	const { width, height } = pen.canvas;
	pen.drawImage(image, 0, 0, width, height);
	image.close();
	return pen.getImageData(0, 0, width, height).data;
}

self.onmessage = ({ data }) => {
	try {
		if (data.begin) {
			gif = new Gif(data.begin);
			pen = new OffscreenCanvas(data.begin.width, data.begin.height).getContext("2d", { alpha: false, willReadFrequently: true });
			return;
		}
		if (data.look) gif.look(pixelsOf(data.look));
		const bytes = data.add ? gif.add(pixelsOf(data.add), data.time) : data.end ? gif.end() : new Uint8Array(0);
		self.postMessage({ bytes }, [bytes.buffer]);
	} catch (e) {
		self.postMessage({ error: e?.message ?? String(e) });
	}
};
