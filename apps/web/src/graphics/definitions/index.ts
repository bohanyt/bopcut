import { graphicsRegistry } from "../registry";
import { ellipseGraphicDefinition } from "./ellipse";
import { polygonGraphicDefinition } from "./polygon";
import { rectangleGraphicDefinition } from "./rectangle";
import { starGraphicDefinition } from "./star";
import { iconGraphicDefinition } from "./icon";
import { lineGraphicDefinition, arrowGraphicDefinition, pathGraphicDefinition } from "./strokes";
import { hitEffectGraphicDefinitions } from "./hit-effects";
import { handDrawnGraphicDefinitions } from "./hand-drawn";
import { controllerGraphicDefinition } from "./controller";
import { camera3dGraphicDefinition, ground3dGraphicDefinition, light3dGraphicDefinition } from "./space3d";

const defaultGraphicDefinitions = [
	rectangleGraphicDefinition,
	ellipseGraphicDefinition,
	polygonGraphicDefinition,
	starGraphicDefinition,
	lineGraphicDefinition,
	arrowGraphicDefinition,
	pathGraphicDefinition,
	iconGraphicDefinition,
	...hitEffectGraphicDefinitions,
	...handDrawnGraphicDefinitions,
	camera3dGraphicDefinition,
	light3dGraphicDefinition,
	ground3dGraphicDefinition,
	controllerGraphicDefinition,
];

export function registerDefaultGraphics(): void {
	for (const definition of defaultGraphicDefinitions) {
		if (graphicsRegistry.has(definition.id)) {
			continue;
		}
		graphicsRegistry.register({
			key: definition.id,
			definition,
		});
	}
}

export {
	ellipseGraphicDefinition,
	polygonGraphicDefinition,
	rectangleGraphicDefinition,
	starGraphicDefinition,
};
export { STROKE_ALIGN_PARAM } from "./shared";
