import type { Framing } from "./plan";

type Size = { width: number; height: number };
const clamp = (value: number, from: number, to: number) => Math.min(Math.max(value, from), Math.max(from, to));

/** The place and size of a picture so that what is left of it after the crop fills the frame, and how much of its area is seen (0 to 1). */
export function framed(picture: Size, canvas: Size, { crop = {}, at, whole }: Framing): { params: Record<string, number>; seen: number } {
	if (whole) return { params: {}, seen: 1 };
	const { width, height } = picture, [left, right, top, bottom] = [(crop.left ?? 0) * width, (crop.right ?? 0) * width, (crop.top ?? 0) * height, (crop.bottom ?? 0) * height].map((each) => each / 100);
	const [wide, high] = [width - left - right, height - top - bottom], seenWide = Math.min(wide, (high * canvas.width) / canvas.height), seenHigh = (seenWide * canvas.height) / canvas.width;
	const x = clamp(at ? (at[0] / 100) * width : left + wide / 2, left + seenWide / 2, width - right - seenWide / 2), y = clamp(at ? (at[1] / 100) * height : top + high / 2, top + seenHigh / 2, height - bottom - seenHigh / 2);
	// At scale 1 the editor fits the whole picture into the frame.
	const zoom = canvas.width / seenWide, scale = Math.round((zoom / Math.min(canvas.width / width, canvas.height / height)) * 10000) / 10000, [moveX, moveY] = [(width / 2 - x) * zoom, (height / 2 - y) * zoom].map(Math.round);
	return {
		params: { ...(scale !== 1 && { "transform.scaleX": scale, "transform.scaleY": scale }), ...(moveX && { "transform.positionX": moveX }), ...(moveY && { "transform.positionY": moveY }) },
		seen: (seenWide * seenHigh) / (wide * high),
	};
}
