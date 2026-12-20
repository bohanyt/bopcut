// The picture of a 3D model in Media and on its clip: the model by itself, seen a little from the side and
// from above so its shape reads, on a plain background. Drawn once and kept with the project
// (core/managers/media-manager requestThumbnail).
import type { MediaFile } from "@/media/media-file";
import { loadModelTools } from "./graphics";

/** As wide for its height as the cards in Media and the pictures on clips. */
const SIZE = { width: 320, height: 180 };
const LOOK = {
	cameraOrbit: 25, cameraElevation: 15, cameraDistance: 3.6,
	modelBackground: "gradient", modelBackgroundColor: "#5b6472", modelBackgroundBottom: "#2b2f37",
};

/** A model's picture as a JPEG data URL. Throws with the reason when it cannot be drawn. */
export async function modelPicture({ id, file, signal }: { id: string; file: MediaFile; signal?: AbortSignal }): Promise<string> {
	const { drawModelOnce } = await loadModelTools();
	const canvas = await drawModelOnce({ id, file, params: LOOK, ...SIZE, signal });
	const bytes = new Uint8Array(await (await canvas.convertToBlob({ type: "image/jpeg", quality: 0.85 })).arrayBuffer());
	return `data:image/jpeg;base64,${btoa(String.fromCharCode(...bytes))}`;
}
