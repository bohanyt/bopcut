// What the panel and the screen reader say about a roll, slip or slide: how far it moved, and what stops it.
import type { FrameRate } from "opencut-wasm";
import type { Locale } from "@/i18n/locale";
import type { StaticMessageKey } from "@/i18n/translate";
import type { useI18n } from "@/i18n/provider";
import { TICKS_PER_SECOND } from "@/wasm";
import type { FineTrim, FineTrimKind, FineTrimLimit } from "@/timeline/fine-trim";
import type { FineTrimNotice, FineTrimView } from "@/timeline/fine-trim-store";

type Translate = ReturnType<typeof useI18n>["t"];

/** The edits' names, the same as in the Undo history. */
export const FINE_TRIM_NAMES: Record<FineTrimKind, StaticMessageKey> = { roll: "history.roll", slip: "history.slip", slide: "history.slide" };

export function formatSeconds(seconds: number, locale: Locale): string {
	return new Intl.NumberFormat(locale, { maximumFractionDigits: 2 }).format(seconds);
}

/** "5 frames later", or for a slip where in the recording; from a second on, the seconds too. */
export function movedText({ t, locale, kind, frames, fps }: { t: Translate; locale: Locale; kind: FineTrimKind; frames: number; fps: FrameRate }): string {
	if (frames === 0) return t("fineTrim.notMoved");
	const count = Math.abs(frames);
	const later = frames > 0;
	const amount = kind === "slip"
		? count === 1 ? t(later ? "fineTrim.slipLaterOne" : "fineTrim.slipEarlierOne") : t(later ? "fineTrim.slipLater" : "fineTrim.slipEarlier", { count })
		: count === 1 ? t(later ? "fineTrim.laterOne" : "fineTrim.earlierOne") : t(later ? "fineTrim.later" : "fineTrim.earlier", { count });
	const seconds = (count * fps.denominator) / fps.numerator;
	return seconds < 1 ? amount : t("fineTrim.withSeconds", { amount, seconds: formatSeconds(seconds, locale) });
}

/** Where it is now: the cut, the slid clip's start, or the part of the recording a slipped clip starts with. */
export function placeText({ t, locale, view: { trim, result } }: { t: Translate; locale: Locale; view: Pick<FineTrimView, "trim" | "result"> }): string {
	const { overlay, main, audio } = result.tracks;
	const clip = [...overlay, main, ...audio].find(({ id }) => id === trim.ref.trackId)?.elements.find(({ id }) => id === trim.ref.elementId);
	if (!clip) return "";
	const seconds = (time: number) => formatSeconds(time / TICKS_PER_SECOND, locale);
	if (trim.kind === "slip") return t("fineTrim.recordingFrom", { seconds: seconds(clip.trimStart) });
	return t(trim.kind === "roll" ? "fineTrim.cutAt" : "fineTrim.startsAt", { seconds: seconds(clip.startTime) });
}

/** Why it goes no further, naming the clip as the person sees it beside the edit. */
export function limitText({ t, trim, limit }: { t: Translate; trim: FineTrim; limit: FineTrimLimit }): string {
	const { elementId, reason } = limit;
	// The way back is free up to the timeline's start: the limit then names the clip that moves.
	if (reason === "clip" && trim.elementIds.has(elementId)) return t("fineTrim.limit.start");
	const named = () => [...trim.from.overlay, trim.from.main, ...trim.from.audio].flatMap((track) => [...track.elements]).find(({ id }) => id === elementId)?.name ?? "";
	const clip = elementId === trim.before?.elementId ? t("fineTrim.clipBefore")
		: elementId === trim.after?.elementId || (trim.kind === "roll" && elementId === trim.ref.elementId) ? t("fineTrim.clipAfter")
			: elementId === trim.ref.elementId ? t("fineTrim.thisClip")
				: t("fineTrim.named", { name: named() });
	return t(`fineTrim.limit.${reason}`, { clip });
}

export function noticeText({ t, notice }: { t: Translate; notice: Pick<FineTrimNotice, "kind" | "reason"> }): string {
	if (notice.reason === "one-clip") return t("fineTrim.refused.oneClip");
	if (notice.reason === "no-recording") return t("fineTrim.refused.noRecording");
	return t(notice.kind === "slide" ? "fineTrim.refused.slide" : "fineTrim.refused.roll");
}
