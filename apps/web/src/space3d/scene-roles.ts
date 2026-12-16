import type { GraphicElement, TimelineElement } from "@/timeline";
import { CAMERA_3D_ID } from "./camera";
import { GROUND_3D_ID, LIGHT_3D_ID } from "./lights";

const ROLES: ReadonlySet<string> = new Set([CAMERA_3D_ID, LIGHT_3D_ID, GROUND_3D_ID]);

/** Whether a clip is a 3D scene's camera, a light or its ground: it shows nothing anywhere else. */
export const isSceneClip = (element: TimelineElement): element is GraphicElement => element.type === "graphic" && ROLES.has(element.definitionId);
