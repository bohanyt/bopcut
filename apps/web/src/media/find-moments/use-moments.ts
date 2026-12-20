// The moments of the recording that is read (#1725): what the AI proposed and the person kept, and putting a
// passage on the timeline, which the AI hears about when the passage is one of them.
import { useMemo, useRef, useState } from "react";
import { useActionShortcut } from "@/actions/shortcut-label";
import { isSamePassage, type Moment } from "@/candidates/moments";
import { useCandidates } from "@/candidates/use-candidates";
import { useEditor } from "@/editor/use-editor";
import { useI18n } from "@/i18n/provider";
import { onSource } from "@/media/source-view";
import type { ClipMediaAsset } from "@/media/types";
import type { SourceWord } from "@/media/words";
import { formatTime } from "@/retrieval/time";
import type { TimelineElement } from "@/timeline";
import { playedSpan } from "@/timeline/word-cuts";
import { isCoarsePointer } from "@/utils/platform";
import { addPassages, playedOnce } from "./add";

export type Span = { from: number; to: number };

/** The parts of the recording that play on the open timeline (source seconds). */
export function useOnTimeline(mediaId: string): Span[] {
	const spans = useEditor((e) => {
		const tracks = e.scenes.getActiveSceneOrNull()?.tracks;
		if (!tracks) return "";
		return [tracks.main, ...tracks.overlay, ...tracks.audio].flatMap((track): TimelineElement[] => track.elements)
			.filter((element) => "mediaId" in element && element.mediaId === mediaId)
			.map((element) => { const { from, to } = playedSpan(element); return `${from} ${to}`; }).join(",");
	});
	return useMemo(() => (spans ? spans.split(",").map((span) => { const [from, to] = span.split(" ").map(Number); return { from, to }; }) : []), [spans]);
}

/** Whether the middle of a passage plays on the timeline. */
export const isOnTimeline = (spans: readonly Span[], { start, end }: { start: number; end: number }): boolean =>
	spans.some(({ from, to }) => (start + end) / 2 >= from && (start + end) / 2 < to);

/** How much a moment and `part` share (seconds); 0 when it is less than half of the shorter one. */
function shared({ start, end }: Moment, part: Span): number {
	const both = Math.min(part.to, end) - Math.max(part.from, start);
	return both > 0 && both >= Math.min(part.to - part.from, end - start) / 2 ? both : 0;
}

/** The moment `part` is, also after its ends were moved: the one it shares most with. */
export function momentOf(moments: readonly Moment[], part: Span): Moment | null {
	let best: Moment | null = null, most = 0;
	for (const moment of moments) {
		const both = shared(moment, part);
		if (both > most) {
			best = moment;
			most = both;
		}
	}
	return best;
}

/** Every moment that is on the timeline once `part` is; a rejected one only when `part` is that passage, not one around it. */
export const momentsIn = (moments: readonly Moment[], part: Span): Moment[] =>
	moments.filter((moment) => (moment.state === "rejected" ? isSamePassage(moment, { start: part.from, end: part.to }) : shared(moment, part) > 0));

export function useMoments({ asset, duration, words }: { asset: ClipMediaAsset; duration: number; words: SourceWord[] }) {
	const { t } = useI18n();
	const editor = useEditor();
	const { candidates, loaded, send } = useCandidates();
	const moments = useMemo(() => candidates.recordings.find(({ mediaId }) => mediaId === asset.id)?.moments ?? [], [candidates, asset.id]);
	const used = useOnTimeline(asset.id);
	/** What happened to the last passage. */
	const [said, setSaid] = useState<string | null>(null);
	const undoKey = useActionShortcut("undo");

	const decide = async (decision: object) => {
		if (!await send({ mediaId: asset.id, ...decision })) setSaid(t("candidates.saveFailed"));
	};
	const decideRef = useRef(decide);
	decideRef.current = decide;

	/** Adds the passages after one another; whether they are on the timeline now. */
	const add = (parts: Span[]): boolean => {
		const result = addPassages({ editor, asset, duration, words, parts });
		if (result === "none") return false;
		onSource(asset.id, (controls) => controls.pause());
		const undo = undoKey && !isCoarsePointer() ? ` ${t("moments.undoKey", { shortcut: undoKey })}` : "";
		const [{ from, to }] = parts;
		setSaid(result === "mainLocked" ? t("moments.mainLocked")
			: (parts.length > 1 ? t("moments.addedSeveral", { count: parts.length })
				: t(asset.type === "audio" ? "moments.addedSound" : "moments.added", { from: formatTime(from), to: formatTime(to) })) + undo);
		if (result !== "added") return false;
		const picked = new Set<string>();
		for (const part of playedOnce(parts)) {
			for (const { id } of momentsIn(moments, part)) {
				if (picked.has(id)) continue;
				picked.add(id);
				void decideRef.current({ momentId: id, action: "pick", start: part.from, end: part.to });
			}
		}
		return true;
	};
	const keep = ({ from, to }: Span) => {
		void decide({ action: "keep", start: from, end: to, title: momentOf(moments, { from, to })?.title ?? titleOf(words, { from, to }) });
		setSaid(t("moments.kept"));
	};
	return { moments, loaded, used, said, setSaid, add, keep, decide };
}

/** A kept passage is called by its first words, or by its time where nobody speaks. */
export function titleOf(words: readonly SourceWord[], { from, to }: Span): string {
	const inside = words.filter((word) => (word.start + word.end) / 2 >= from && (word.start + word.end) / 2 < to).map(({ text }) => text.trim()).filter(Boolean);
	return inside.length ? `${inside.slice(0, 8).join(" ").slice(0, 80)}${inside.length > 8 ? "…" : ""}` : `${formatTime(from)}–${formatTime(to)}`;
}
