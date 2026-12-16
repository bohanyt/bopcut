// A 3D scene measures places in canvas pixels, like any clip: the canvas is a flat sheet in it (x to the
// right, y down, z toward the viewer), and the starting camera sees exactly that sheet. The 3D code works
// in its own units, in which a model fitted to the frame is 2 units large, so a pixel is a part of those.

/** The camera a 3D scene (and a 3D clip on its own) starts with: how far from what it looks at, and its view in degrees. */
export const START_DISTANCE = 3.5;
export const START_FOV = 45;

/** How high the canvas is in the 3D code's units: what the starting camera sees at the point it looks at. */
export const CANVAS_UNITS = 2 * START_DISTANCE * Math.tan((START_FOV * Math.PI) / 360);

/** The 3D code's units in one canvas pixel, for a canvas this high. */
export const unitsPerPixel = (canvasHeight: number): number => CANVAS_UNITS / Math.max(1, canvasHeight);

/**
 * How large a model fitted to the frame is in a 3D scene, so it looks as large as on its own: there its
 * picture is a square fitted into the canvas, so a portrait canvas shows it smaller.
 */
export const fittedModelScale = (canvas: { width: number; height: number }): number =>
	Math.min(canvas.width, canvas.height) / Math.max(1, canvas.height);
