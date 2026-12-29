// How the length and the shape of a project are written, for its lists: the page of projects in the editor and the
// first page of the program (app/home.html), which loads nothing else of the editor.

/** Shapes that have a name people know. */
const SHAPES = [[16, 9], [9, 16], [1, 1], [4, 5], [5, 4], [4, 3], [3, 4], [2, 3], [3, 2], [21, 9]];

export const shapeOf = (width, height) => SHAPES.find(([a, b]) => Math.abs(width / height / (a / b) - 1) < 0.005)?.join(":") ?? `${width} × ${height}`;

/** Minutes and seconds, with the hours before them when there are any. */
export function lengthOf(seconds) {
	const whole = Math.round(seconds);
	const parts = [Math.floor(whole / 60) % 60, whole % 60].map((part) => String(part).padStart(2, "0"));
	return whole < 3600 ? parts.join(":").replace(/^0/, "") : [Math.floor(whole / 3600), ...parts].join(":");
}
