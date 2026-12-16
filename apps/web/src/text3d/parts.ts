// The words and letters of text in 3D, as its panel lists them: counted as they are drawn (textLetters), so
// a number here is the part that moves.
import type { ParamValues } from "@/params";
import type { ElementAnimations } from "@/animation/types";
import { parsePartKey, partParamDefinition } from "@/model3d/parts";
import { textLetters } from "@/text/draw-styled";
import type { TextCanvasContext } from "@/text/layout";
import { getTextMeasurementContext, measureTextElement } from "@/text/measure-element";
import type { TextElement } from "@/timeline";

export type TextPart = { name: string; number: number; text: string };
export type TextWordPart = TextPart & { letters: TextPart[] };

export function textParts(element: TextElement, canvasHeight: number, ctx: TextCanvasContext): TextWordPart[] {
	const { letters, words } = textLetters(ctx, measureTextElement({ element, canvasHeight, localTime: 0, ctx }));
	const parts = words.map((_, i): TextWordPart => ({ name: `word_${i + 1}`, number: i + 1, text: "", letters: [] }));
	for (const [i, { text, real, word }] of letters.entries()) {
		const shown = real ?? text;
		parts[word].text += shown;
		parts[word].letters.push({ name: `letter_${i + 1}`, number: i + 1, text: shown });
	}
	return parts;
}

/** The same, measured with the editor's own canvas; none where there is nothing to measure with. */
export function listTextParts(element: TextElement, canvasHeight: number): TextWordPart[] {
	try {
		return textParts(element, canvasHeight, getTextMeasurementContext());
	} catch {
		return [];
	}
}

/** A clip's settings with its part `name` (without one: every part) back at rest, its keyframes gone. */
export function putBack({ params, animations }: { params: ParamValues; animations?: ElementAnimations }, name?: string) {
	const partOf = (key: string) => {
		const part = parsePartKey(key);
		return part && (name === undefined || part.name === name) ? part : null;
	};
	return {
		params: Object.fromEntries(Object.entries(params).map(([key, value]) => {
			const part = partOf(key);
			return [key, part ? partParamDefinition(part.name, part.channel).default : value];
		})) as ParamValues,
		...(animations && { animations: Object.fromEntries(Object.entries(animations).filter(([key]) => !partOf(key))) as ElementAnimations }),
	};
}
