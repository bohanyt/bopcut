// A controller: a clip that shows nothing and only has a place, for other clips to be attached to. One set of
// keyframes on it moves, turns and scales them all.
import type { TimelineElement } from "@/timeline";

export const CONTROLLER_ID = "controller";

export const isController = (element: TimelineElement): boolean => element.type === "graphic" && element.definitionId === CONTROLLER_ID;

/** How large its mark on the canvas is at a scale of 1, next to the canvas's shorter side. */
export const CONTROLLER_PART = 0.1;
