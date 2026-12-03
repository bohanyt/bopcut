export const CORNER_RADIUS_MIN = 0;
export const CORNER_RADIUS_MAX = 100;

/** One box around the whole text, one around each line, or one around each word. */
export type TextBackgroundShape = "block" | "line" | "word";
export const TEXT_BACKGROUND_SHAPES: readonly TextBackgroundShape[] = ["block", "line", "word"];

export interface TextBackground {
	enabled: boolean;
	color: string;
	shape?: TextBackgroundShape;
	cornerRadius?: number;
	paddingX?: number;
	paddingY?: number;
	offsetX?: number;
	offsetY?: number;
	/** A border inside the box's edge (a quote card's frame): its color, and its width in canvas pixels (0: none). */
	borderColor?: string;
	borderWidth?: number;
}
