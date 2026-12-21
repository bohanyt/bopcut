import type { CreateTextElement, TextElement } from "@/timeline";
import { textWidthShare } from "./frame-room";
import { getTextMeasurementContext, measureTextElement } from "./measure-element";

/** The most of the frame's height a new text takes; of its width, textWidthShare. */
const MAX_HEIGHT_SHARE = 0.8;

/**
 * A new text at a size that stays inside the frame. The default size is set against the frame's
 * height, so on a vertical frame a short line came out wider than the frame. Text that fits keeps its
 * size, and so does any text when there is nothing to measure with.
 */
export function fitNewTextToCanvas<T extends CreateTextElement>({
	element,
	canvas,
}: {
	element: T;
	canvas: { width: number; height: number };
}): T {
	let fontSize = Number(element.params.fontSize);
	if (!(fontSize > 0) || !(canvas.width > 0) || !(canvas.height > 0)) return element;
	let ctx: ReturnType<typeof getTextMeasurementContext>;
	try {
		ctx = getTextMeasurementContext();
	} catch {
		return element;
	}
	const scaleX = Math.abs(Number(element.params["transform.scaleX"] ?? 1)) || 1;
	const scaleY = Math.abs(Number(element.params["transform.scaleY"] ?? 1)) || 1;
	const start = fontSize;
	// Width does not shrink exactly with the font (spacing and padding), so measure again after each step.
	for (let pass = 0; pass < 3; pass++) {
		const probe = { ...element, id: "", params: { ...element.params, fontSize } } as TextElement;
		const { visualRect } = measureTextElement({ element: probe, canvasHeight: canvas.height, localTime: 0, ctx });
		const over = Math.max(
			(visualRect.width * scaleX) / (canvas.width * textWidthShare(canvas)),
			(visualRect.height * scaleY) / (canvas.height * MAX_HEIGHT_SHARE),
		);
		if (!(over > 1)) break;
		fontSize = Math.max(1, Math.floor((fontSize / over) * 10) / 10);
	}
	return fontSize === start ? element : { ...element, params: { ...element.params, fontSize } };
}
