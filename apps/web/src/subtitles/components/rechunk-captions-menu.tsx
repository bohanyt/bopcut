"use client";

// "Words per caption" on a caption's menu: the captions of its track (or the selected ones) are made
// again with another count from the times their words keep, as one Undo step.
import { toast } from "sonner";
import { HugeiconsIcon } from "@hugeicons/react";
import { TextWrapIcon } from "@hugeicons/core-free-icons";
import { ContextMenuItem, ContextMenuSub, ContextMenuSubContent, ContextMenuSubTrigger } from "@/components/ui/context-menu";
import { TracksSnapshotCommand } from "@/commands/timeline/tracks-snapshot";
import { useEditor } from "@/editor/use-editor";
import { FONT_WAIT_MS, loadFonts } from "@/fonts/google-fonts";
import { useI18n } from "@/i18n/provider";
import { getTextMeasurementContext } from "@/text/measure-element";
import type { ElementRef, TextElement, TimelineElement } from "@/timeline";
import { followClipLinks } from "@/timeline/caption-link";
import { getFontsForElements } from "@/timeline/element-utils";
import { isLockedElement } from "@/timeline/lock";
import { waitAtMost } from "@/utils/abort";
import { WORDS_PER_CAPTION_CHOICES } from "../caption-choices-store";
import { rechunkCaptions } from "../rechunk";
import { canReplaceSubtitles } from "./replace-subtitles-menu-item";

/**
 * The captions to make again: the selected ones of this track when the clicked caption is one of
 * several selected there, else every caption of the track. Locked ones stay out.
 */
export function rechunkTargets({ element, track, selected }: {
	element: TimelineElement;
	track: { id: string; locked?: boolean; elements: readonly TimelineElement[] };
	selected: readonly ElementRef[];
}): TextElement[] {
	const captions = track.elements.filter((clip): clip is TextElement => clip.type === "text" && !!clip.caption && !isLockedElement(track, clip));
	const picked = new Set(selected.filter(({ trackId }) => trackId === track.id).map(({ elementId }) => elementId));
	const chosen = captions.filter(({ id }) => picked.has(id));
	return chosen.length > 1 && picked.has(element.id) ? chosen : captions;
}

export function RechunkCaptionsMenu({ element, track, selected }: {
	element: TimelineElement;
	track: { id: string; locked?: boolean };
	selected: readonly ElementRef[];
}) {
	const editor = useEditor();
	const { t } = useI18n();
	if (!canReplaceSubtitles(element, track)) return null;

	const rechunk = async (wordsPerCue: number) => {
		const lane = (tracks: NonNullable<ReturnType<typeof editor.scenes.getActiveSceneOrNull>>["tracks"]) =>
			[...tracks.overlay, tracks.main].find(({ id }) => id === track.id);
		const opened = editor.scenes.getActiveSceneOrNull();
		const first = opened && lane(opened.tracks);
		if (!opened || !first) return;
		// Measured in the fonts they show in, to keep each caption's edge.
		await waitAtMost(loadFonts({ fonts: getFontsForElements(rechunkTargets({ element, track: first, selected })) }), FONT_WAIT_MS);
		// Read again after the wait: the timeline may have changed meanwhile.
		const scene = editor.scenes.getActiveSceneOrNull();
		const before = scene?.id === opened.id ? scene.tracks : null;
		const current = before && lane(before);
		if (!before || !current) return;
		const result = rechunkCaptions({
			captions: rechunkTargets({ element, track: current, selected }),
			track: current.elements,
			wordsPerCue,
			canvasHeight: editor.project.getCanvasSize().height,
			ctx: getTextMeasurementContext(),
			human: !editor.command.isAgent,
		});
		const keptNote = result.kept ? { description: t("captions.rechunkKept", { count: result.kept }) } : undefined;
		if (!result.removed.length) {
			toast(t("captions.rechunkNone"), keptNote);
			return;
		}
		const removed = new Set(result.removed);
		const withChunks = <T extends { id: string; elements: TimelineElement[] }>(lane: T): T =>
			lane.id !== track.id ? lane : {
				...lane,
				elements: [...lane.elements.filter(({ id }) => !removed.has(id)), ...result.added].sort((a, b) => a.startTime - b.startTime),
			};
		// Transition parts of a caption that became new clips follow them, in the same Undo step.
		const after = followClipLinks({ before, after: { ...before, main: withChunks(before.main), overlay: before.overlay.map(withChunks) } });
		editor.command.execute({
			command: new TracksSnapshotCommand({
				before, after, ripples: false,
				selectedElements: result.added.map(({ id }) => ({ trackId: track.id, elementId: id })),
			}),
		});
		toast.success(t("captions.rechunked", { from: result.removed.length, to: result.added.length, count: wordsPerCue }), keptNote);
	};

	return (
		<ContextMenuSub>
			<ContextMenuSubTrigger icon={<HugeiconsIcon icon={TextWrapIcon} />} data-rechunk-captions>
				{t("captions.wordsPerCaption")}
			</ContextMenuSubTrigger>
			<ContextMenuSubContent>
				{WORDS_PER_CAPTION_CHOICES.map((count) => (
					<ContextMenuItem
						key={count}
						onClick={(event: React.MouseEvent) => {
							event.stopPropagation();
							rechunk(count).catch(() => toast.error(t("captions.rechunkFailed")));
						}}
					>
						{t("captions.rechunkTo", { count })}
					</ContextMenuItem>
				))}
			</ContextMenuSubContent>
		</ContextMenuSub>
	);
}
