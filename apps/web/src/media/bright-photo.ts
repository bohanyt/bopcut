// An `.hdr` photo (light far brighter than white, which no browser shows) as the picture the editor keeps it as:
// see model3d/hdr.ts. It is made in the browser when the file is imported.
import { brightPictureName, hdrAsPicture } from "@/model3d/hdr";

export async function hdrPictureFile(hdr: File): Promise<File> {
	const { width, height, rgba } = hdrAsPicture(new Uint8Array(await hdr.arrayBuffer()));
	const canvas = new OffscreenCanvas(width, height);
	const context = canvas.getContext("2d");
	if (!context) throw new Error("Could not store the .hdr picture");
	// Every pixel is solid, so each byte is stored as it is.
	context.putImageData(new ImageData(new Uint8ClampedArray(rgba.buffer as ArrayBuffer, rgba.byteOffset, rgba.length), width, height), 0, 0);
	const png = await canvas.convertToBlob({ type: "image/png" });
	return new File([png], brightPictureName(hdr.name), { type: "image/png", lastModified: hdr.lastModified });
}
