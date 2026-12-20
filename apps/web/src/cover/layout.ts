// Where everything on a cover goes (pure): the frame behind, the cut-out subject, two lines of big text. Worked
// out for 16:9, 1:1, 4:5 and 9:16 so that it reads at 150 pixels wide, and so that what apps lay over a cover
// (the length of a video, the crop of a profile grid, a title at the bottom) covers only the subject's body.
import { fillScale } from "@/media/fill-scale";
import type { ParamValues } from "@/params";
import { FONT_SIZE_SCALE_REFERENCE } from "@/text/typography";

export type Size = { width: number; height: number };
/** The part of a picture that holds the subject, each side as a share of the picture's (0 to 1). */
export type SubjectBox = { left: number; top: number; right: number; bottom: number };

/** The frame of a wide cover, for the video whose own frame is not 16:9. */
export const WIDE_COVER: Size = { width: 1920, height: 1080 };
const isWide = ({ width, height }: Size) => width / height >= 1.2;
/** Whether a frame is 16:9 already. */
export const isWideFrame = ({ width, height }: Size) => Math.abs(width / height - 16 / 9) < 0.01;

/** The letters' height as a share of the frame's shorter side. */
const LETTERS = 0.16;
/** The outline round the subject, in pixels of a frame whose shorter side is 1080. */
const OUTLINE = 24;
/** Behind a subject the picture is a little larger, so its blurred edges are outside the frame. */
const BEHIND_SUBJECT = 1.08;
export const BEHIND_BLUR = 60;
export const BEHIND_BRIGHTNESS = -35;

/** The two lines, from the frame's centre, in canvas pixels. A line too long for its place gets smaller. */
export function coverLineParams(canvas: Size): [ParamValues, ParamValues] {
	const { width, height } = canvas;
	const letters = LETTERS * Math.min(width, height);
	const wide = isWide(canvas);
	// An upright cover keeps its text out of what a profile grid crops.
	const top = (width / height < 0.7 ? 0.14 : 0.05) * height;
	const first = wide ? 0.38 * height : top + 0.6 * letters;
	const second = wide ? 0.57 * height : first + 1.15 * letters;
	const line = (middle: number, color: string): ParamValues => ({
		fontFamily: "Anton",
		textCase: "upper",
		fontSize: round((letters * FONT_SIZE_SCALE_REFERENCE) / height, 2),
		textAlign: wide ? "left" : "center",
		color,
		"stroke.inner.color": "#000000",
		"stroke.inner.width": 0.12,
		"shadow.color": "#000000",
		"shadow.opacity": 0.6,
		"shadow.blur": 12,
		"shadow.offsetY": 6,
		"fit.width": Math.round((wide ? 0.46 : 0.88) * width),
		"fit.lines": 1,
		"transform.positionX": wide ? Math.round(-0.45 * width) : 0,
		"transform.positionY": Math.round(middle - height / 2),
	});
	return [line(first, "#ffffff"), line(second, "#ffd60a")];
}

/** The size at which the picture covers the whole frame. */
export function coverPictureParams(canvas: Size, picture: Partial<Size>): ParamValues {
	const scale = round(fillScale({ media: picture, canvas }) ?? 1, 4);
	return { "transform.scaleX": scale, "transform.scaleY": scale };
}

/** A subject this small or this large (a share of the picture) is no subject: a speck, or the whole picture. */
const isSubject = ({ left, top, right, bottom }: SubjectBox) => {
	const share = (right - left) * (bottom - top);
	return share >= 0.03 && share <= 0.95;
};

/** Where the subject goes, how wide its outline is, and where the picture it was cut out of goes behind it. */
export type SubjectPlace = { params: ParamValues; outline: number; behind: ParamValues };

/**
 * The subject's place for a cutout of this size (its picture's); null when the box is no subject. The subject
 * stands on the frame's bottom edge: mostly it was cut off there by the picture.
 */
export function coverSubject({ canvas, cut, box }: { canvas: Size; cut: Size; box: SubjectBox | null }): SubjectPlace | null {
	if (!box || !isSubject(box)) return null;
	const { width, height } = canvas;
	const wide = isWide(canvas);
	const [, second] = coverLineParams(canvas);
	const letters = LETTERS * Math.min(width, height);
	// Below the text, or beside it on a wide cover.
	const room = wide
		? { width: 0.5 * width, height: 0.9 * height }
		: { width: 0.92 * width, height: height / 2 - Number(second["transform.positionY"]) - 0.6 * letters - 0.03 * height };
	const boxWidth = (box.right - box.left) * cut.width;
	const boxHeight = (box.bottom - box.top) * cut.height;
	/** Canvas pixels for a pixel of the cutout. */
	const size = Math.min(room.height / boxHeight, room.width / boxWidth);
	const shown = boxWidth * size;
	// One cut off by a side of the picture stands against that side, or its straight cut would show.
	const cutLeft = box.left <= 0.01;
	const cutRight = box.right >= 0.99;
	let middle = (wide ? 0.7 : 0.5) * width;
	if (cutRight && !cutLeft) middle = width - shown / 2;
	else if (cutLeft && !cutRight && !wide) middle = shown / 2;
	const shortSide = Math.min(cut.width, cut.height) * size;
	return {
		params: placed({ canvas, cut, size, left: middle - ((box.left + box.right) / 2) * cut.width * size, top: height - box.bottom * cut.height * size }),
		behind: behindSubject({ canvas, cut, box, size, shown: { left: middle - shown / 2, top: height - boxHeight * size, right: middle + shown / 2, bottom: height } }),
		// The outline's width counts for a clip whose shorter side shows at 1080 pixels.
		outline: Math.min(60, Math.max(1, Math.round((OUTLINE * Math.min(width, height)) / shortSide))),
	};
}

/**
 * Where the blurred picture goes behind its enlarged subject, so that the subject is not seen twice: at the
 * subject's own size it is right behind it; a picture that has to be larger to cover the frame goes where the
 * least of it shows beside the sharp one.
 */
function behindSubject({ canvas, cut, box, size, shown }: { canvas: Size; cut: Size; box: SubjectBox; size: number; shown: SubjectBox }): ParamValues {
	const fills = Math.max(canvas.width / cut.width, canvas.height / cut.height);
	const scale = Math.max(fills, size) * BEHIND_SUBJECT;
	const [wide, high] = [cut.width * scale, cut.height * scale];
	const [endX, endY] = [canvas.width - wide, canvas.height - high];
	const within = (value: number, end: number) => Math.min(0, Math.max(end, value));
	const right = {
		left: within((shown.left + shown.right) / 2 - ((box.left + box.right) / 2) * wide, endX),
		top: within((shown.top + shown.bottom) / 2 - ((box.top + box.bottom) / 2) * high, endY),
	};
	if (size >= fills) return placed({ canvas, cut, size: scale, ...right });
	/** How much of the blurred subject is in the frame and not behind the sharp one, in pixels. */
	const seen = ({ left, top }: { left: number; top: number }) => {
		const blurred = {
			left: Math.max(0, left + box.left * wide), top: Math.max(0, top + box.top * high),
			right: Math.min(canvas.width, left + box.right * wide), bottom: Math.min(canvas.height, top + box.bottom * high),
		};
		const hidden = {
			left: Math.max(blurred.left, shown.left), top: Math.max(blurred.top, shown.top),
			right: Math.min(blurred.right, shown.right), bottom: Math.min(blurred.bottom, shown.bottom),
		};
		return area(blurred) - area(hidden);
	};
	const places = [right.left, 0, endX].flatMap((left) => [right.top, 0, endY].map((top) => ({ left, top })));
	return placed({ canvas, cut, size: scale, ...places.reduce((best, each) => (seen(each) < seen(best) ? each : best)) });
}

const area = ({ left, top, right, bottom }: SubjectBox) => Math.max(0, right - left) * Math.max(0, bottom - top);

/** A picture's params, from its size (canvas pixels for one of its own) and its top left corner on the canvas. */
function placed({ canvas, cut, size, left, top }: { canvas: Size; cut: Size; size: number; left: number; top: number }): ParamValues {
	const scale = round(size / Math.min(canvas.width / cut.width, canvas.height / cut.height), 4);
	return {
		"transform.scaleX": scale,
		"transform.scaleY": scale,
		"transform.positionX": Math.round(left + (cut.width * size - canvas.width) / 2),
		"transform.positionY": Math.round(top + (cut.height * size - canvas.height) / 2),
	};
}

/** The box around what is more than half opaque in a picture's pixels (RGBA), or null when nothing is. */
export function opaqueBox(pixels: ArrayLike<number>, { width, height }: Size): SubjectBox | null {
	let [left, top, right, bottom] = [width, height, -1, -1];
	for (let y = 0; y < height; y++) {
		for (let x = 0; x < width; x++) {
			if (pixels[(y * width + x) * 4 + 3] <= 127) continue;
			if (x < left) left = x;
			if (x > right) right = x;
			if (y < top) top = y;
			bottom = y;
		}
	}
	return right < 0 ? null : { left: left / width, top: top / height, right: (right + 1) / width, bottom: (bottom + 1) / height };
}

function round(value: number, digits: number): number {
	const unit = 10 ** digits;
	return Math.round(value * unit) / unit;
}
