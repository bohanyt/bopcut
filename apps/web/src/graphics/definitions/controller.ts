import { CONTROLLER_ID } from "@/attach/controller";
import type { GraphicDefinition } from "../types";

/** What other clips are attached to, to move together (see attach/controller). It shows nothing itself. */
export const controllerGraphicDefinition: GraphicDefinition = {
	id: CONTROLLER_ID,
	name: "Controller",
	nameKey: "shapes.controller",
	keywords: ["controller", "attach"],
	params: [],
	role: "controller",
	render: ({ ctx, width, height }) => ctx.clearRect(0, 0, width, height),
};
