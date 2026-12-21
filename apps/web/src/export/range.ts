import type { FrameRate } from "opencut-wasm";
import { TICKS_PER_SECOND } from "@/wasm/ticks";

/** A part of the timeline, in ticks: `end` is not in it. */
export type ExportRange = { start: number; end: number };

/**
 * The part an export makes: on whole frames of `fps` and within the timeline. Null for the whole timeline (none
 * asked for, or one that covers it); `"empty"` when no whole frame is left.
 */
export function exportPart({ range, total, fps }: { range: Partial<ExportRange> | undefined; total: number; fps: FrameRate }): ExportRange | null | "empty" {
	if (!range) return null;
	const frame = (TICKS_PER_SECOND * fps.denominator) / fps.numerator;
	const onFrame = (time: number) => Math.round(Math.round(time / frame) * frame);
	const start = Math.max(0, onFrame(range.start ?? 0));
	const end = range.end === undefined || range.end >= total ? total : onFrame(range.end);
	if (start === 0 && end === total) return null;
	return end - start < frame / 2 ? "empty" : { start, end };
}

/** `lines` (seconds) as a video of the part shows them: from its start, cut at its ends, without those outside it. */
export function linesInPart<Line extends { start: number; end: number }>(lines: readonly Line[], part: ExportRange | null): Line[] {
	if (!part) return [...lines];
	const from = part.start / TICKS_PER_SECOND, to = part.end / TICKS_PER_SECOND;
	return lines.flatMap((line) => {
		const start = Math.max(line.start, from), end = Math.min(line.end, to);
		return end - start < 0.001 ? [] : [{ ...line, start: start - from, end: end - from }];
	});
}

/** A part's place for a file name, as no ":" can be in one: "0m03s-1m20s". */
export function partFileLabel(part: ExportRange): string {
	const at = (ticks: number) => {
		const tenths = Math.round((ticks / TICKS_PER_SECOND) * 10);
		const minutes = Math.floor(tenths / 600), rest = tenths - minutes * 600;
		return `${minutes}m${String(Math.floor(rest / 10)).padStart(2, "0")}${rest % 10 ? `.${rest % 10}` : ""}s`;
	};
	return `${at(part.start)}-${at(part.end)}`;
}
