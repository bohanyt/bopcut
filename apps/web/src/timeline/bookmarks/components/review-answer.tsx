"use client";

// The person's answer to a note an agent staged for review (bookmarks/review.ts), in the notes list and
// in the note's popover: Keep resolves it; Reject leaves it open for the agent to undo the edit. Until
// one of them, the agent cannot change what the note covers. Play listens from just before the note.
import { Cancel01Icon, PlayIcon, Tick02Icon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { Button } from "@/components/ui/button";
import type { EditorCore } from "@/core";
import { DEFAULT_FPS } from "@/fps/defaults";
import { useI18n } from "@/i18n/provider";
import type { Bookmark } from "@/timeline/types";
import { cn } from "@/utils/ui";
import { mediaTimeFromSeconds, snapSeekMediaTime } from "@/wasm";
import { awaitingReview, awaitingUndo } from "../review";

export const keepReview = { review: "kept", resolved: true } as const satisfies Partial<Bookmark>;
export const rejectReview = { review: "rejected" } as const satisfies Partial<Bookmark>;
/** Seconds of lead-in before a review's start when it is played, so the edit is heard in context. */
export const REVIEW_LEAD_IN = 1.5;

/** What a review note says about itself next to its time, or null for an ordinary note. */
export function reviewLabel(bookmark: Bookmark): "review.needs" | "review.rejected" | "review.kept" | null {
	if (awaitingReview(bookmark)) return "review.needs";
	if (awaitingUndo(bookmark)) return "review.rejected";
	return bookmark.review === "kept" ? "review.kept" : null;
}

/** Plays the timeline from just before the note. */
export function auditionNote(editor: EditorCore, bookmark: Bookmark) {
	const fps = editor.project.getActiveOrNull()?.settings.fps ?? DEFAULT_FPS;
	const lead = mediaTimeFromSeconds({ seconds: REVIEW_LEAD_IN });
	editor.playback.pause();
	editor.playback.seek({ time: snapSeekMediaTime({ time: Math.max(0, bookmark.time - lead) as typeof lead, duration: editor.timeline.getTotalDuration(), fps }) });
	editor.playback.revealPlayhead();
	editor.playback.play();
}

/**
 * In place of Resolve on a note the person rejected and the agent has not undone yet: the person can
 * still keep the edit after all (the agent then leaves it), but not resolve the note away unseen.
 */
export function KeepAfterAll({ bookmark, onAnswer, compact = false }: {
	bookmark: Bookmark;
	onAnswer: (updates: Partial<Bookmark>) => void;
	compact?: boolean;
}) {
	const { t } = useI18n();
	if (!awaitingUndo(bookmark)) return null;
	return (
		<Button type="button" variant="outline" size="sm" className={cn(compact && "h-6 shrink-0 px-2 text-[11px]", "gap-1")} onClick={() => onAnswer(keepReview)} data-review-keep-after-all>
			<HugeiconsIcon icon={Tick02Icon} className="!size-3" />
			{t("review.keepAfterAll")}
		</Button>
	);
}

export function ReviewAnswer({ bookmark, onAnswer, onPlay, compact = false }: {
	bookmark: Bookmark;
	onAnswer: (updates: Partial<Bookmark>) => void;
	onPlay?: () => void;
	compact?: boolean;
}) {
	const { t } = useI18n();
	if (!awaitingReview(bookmark)) return null;
	const size = compact ? "h-6 px-2 text-[11px]" : undefined;
	return (
		<div className="flex shrink-0 flex-wrap gap-1" data-review-answer>
			{onPlay && (
				<Button type="button" variant="outline" size="sm" className={cn(size, "gap-1")} aria-label={t("review.play")} title={t("review.play")} onClick={onPlay}>
					<HugeiconsIcon icon={PlayIcon} className="!size-3" />
				</Button>
			)}
			<Button type="button" variant="outline" size="sm" className={cn(size, "gap-1")} onClick={() => onAnswer(keepReview)} data-review-keep>
				<HugeiconsIcon icon={Tick02Icon} className="!size-3" />
				{t("review.keep")}
			</Button>
			<Button type="button" variant="outline" size="sm" className={cn(size, "gap-1")} onClick={() => onAnswer(rejectReview)} data-review-reject>
				<HugeiconsIcon icon={Cancel01Icon} className="!size-3" />
				{t("review.reject")}
			</Button>
		</div>
	);
}
