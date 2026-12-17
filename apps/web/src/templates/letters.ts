// About how many letters a text of a template holds (`TemplateField.fits`), where they cannot be measured: a frame
// of another shape gives it another width, so the number goes along with that (pure).
import type { ParamValues } from "@/params";
import { FONT_SIZE_SCALE_REFERENCE } from "@/text/typography";
import { boxPadding } from "./fit-frame";
import type { TemplateField } from "./types";

/** The smallest a text gets is half its size (`text/fit`): beyond this many times what fits, it runs out of the frame. */
export const MOST_LETTERS = 2;

/** The params of a design's clips, and how high its frame is. */
export type Layout = { params: ReadonlyMap<string, ParamValues>; height: number };

/** The length of its lines together, in font sizes; null for a text that is as wide as it is typed. */
function holds(params: ParamValues = {}, height: number): number | null {
	const width = Number(params["fit.width"] ?? 0), size = (Number(params.fontSize ?? 15) * height) / FONT_SIZE_SCALE_REFERENCE;
	return width > 0 && size > 0 ? (Math.max(1, width - 2 * boxPadding(params)) / size) * (Number(params["fit.lines"] ?? 0) || 1) : null;
}

/** The field in another layout of its design, with how many letters fit there. */
export function refitLetters<F extends Pick<TemplateField, "fits" | "set">>(field: F, before: Layout, after: Layout): F {
	if (field.fits === undefined) return field;
	const shares = field.set.flatMap(({ element, param }) => {
		const [was, is] = param === "content" ? [before, after].map(({ params, height }) => holds(params.get(element), height)) : [];
		return was && is ? [is / was] : [];
	});
	return shares.length ? { ...field, fits: Math.max(1, Math.round(field.fits * Math.min(...shares))) } : field;
}
