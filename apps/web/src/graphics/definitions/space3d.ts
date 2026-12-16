import { CAMERA_3D_ID, CAMERA_3D_PARAMS } from "@/space3d/camera";
import type { GraphicDefinition } from "../types";

/** A 3D scene's camera. It shows nothing itself: the scene is drawn as it sees it. */
export const camera3dGraphicDefinition: GraphicDefinition = {
	id: CAMERA_3D_ID,
	name: "Camera",
	nameKey: "shapes.camera3d",
	keywords: ["camera", "3d"],
	params: CAMERA_3D_PARAMS,
	role: "camera3d",
	render({ ctx, width, height }) {
		ctx.clearRect(0, 0, width, height);
	},
};
