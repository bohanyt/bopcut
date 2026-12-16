import { type ColorCube, lookUp } from "@/effects/lut/cube";
import { createCanvasSurface } from "@/services/renderer/canvas-utils";

const SIZE = 160;
/** The photo of the effect cards. */
const PHOTO = "/effects/preview.jpg";

/** The effect cards' photo through the LUT, as a JPEG data URL; undefined when it cannot be drawn here (the LUT works without it). */
export async function lutThumbnail(cube: ColorCube): Promise<string | undefined> {
	try {
		const response = await fetch(PHOTO);
		if (!response.ok) return undefined;
		const photo = await createImageBitmap(await response.blob());
		const { canvas, context } = createCanvasSurface({ width: SIZE, height: SIZE });
		context.drawImage(photo, 0, 0, SIZE, SIZE);
		photo.close();
		const picture = context.getImageData(0, 0, SIZE, SIZE);
		for (let at = 0; at < picture.data.length; at += 4) {
			const color = lookUp(cube, [picture.data[at] / 255, picture.data[at + 1] / 255, picture.data[at + 2] / 255]);
			for (let channel = 0; channel < 3; channel++) picture.data[at + channel] = Math.round(color[channel] * 255);
		}
		context.putImageData(picture, 0, 0);
		const jpeg = new Uint8Array(await (await canvas.convertToBlob({ type: "image/jpeg", quality: 0.85 })).arrayBuffer());
		return `data:image/jpeg;base64,${btoa(String.fromCharCode(...jpeg))}`;
	} catch {
		return undefined;
	}
}
