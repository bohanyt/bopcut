import { CAMERA_3D_ID, CAMERA_3D_PARAMS } from "@/space3d/camera";
import { GROUND_3D_ID, GROUND_3D_PARAMS, LIGHT_3D_ID, LIGHT_3D_PARAMS } from "@/space3d/lights";
import type { GraphicDefinition } from "../types";

const nothing: GraphicDefinition["render"] = ({ ctx, width, height }) => ctx.clearRect(0, 0, width, height);

/** A 3D scene's camera. It shows nothing itself: the scene is drawn as it sees it. */
export const camera3dGraphicDefinition: GraphicDefinition = {
	id: CAMERA_3D_ID,
	name: "Camera",
	nameKey: "shapes.camera3d",
	keywords: ["camera", "3d"],
	params: CAMERA_3D_PARAMS,
	role: "camera3d",
	render: nothing,
};

/** A light of a 3D scene. */
export const light3dGraphicDefinition: GraphicDefinition = {
	id: LIGHT_3D_ID,
	name: "Light",
	nameKey: "shapes.light3d",
	keywords: ["light", "lamp", "3d"],
	params: LIGHT_3D_PARAMS,
	role: "light3d",
	render: nothing,
};

/** The ground of a 3D scene: what its shadows fall on. The scene draws it, so it goes on without an end in sight. */
export const ground3dGraphicDefinition: GraphicDefinition = {
	id: GROUND_3D_ID,
	name: "Ground",
	nameKey: "shapes.ground3d",
	keywords: ["ground", "floor", "3d"],
	params: GROUND_3D_PARAMS,
	role: "ground3d",
	render: nothing,
};
