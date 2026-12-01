export const CORNER_RADIUS_MIN = 0;
export const CORNER_RADIUS_MAX = 100;

export interface TextBackground {
	enabled: boolean;
	color: string;
	cornerRadius?: number;
	paddingX?: number;
	paddingY?: number;
	offsetX?: number;
	offsetY?: number;
	/** A border inside the box's edge (a quote card's frame): its color, and its width in canvas pixels (0: none). */
	borderColor?: string;
	borderWidth?: number;
}
