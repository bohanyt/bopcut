"use client";

// "Re-place subtitles": puts the imported subtitles of a track that were placed for a line more or fewer
// than they show back on the edge the others share, as one Undo step. Ones moved by hand stay.
import { toast } from "sonner";
import { HugeiconsIcon } from "@hugeicons/react";
import { ClosedCaptionIcon } from "@hugeicons/core-free-icons";
import { ContextMenuItem } from "@/components/ui/context-menu";
import { TracksSnapshotCommand } from "@/commands/timeline/tracks-snapshot";
import { useEditor } from "@/editor/use-editor";
import { FONT_WAIT_MS, loadFonts } from "@/fonts/google-fonts";
import { useI18n } from "@/i18n/provider";
import { getTextMeasurementContext } from "@/text/measure-element";
import type { TextElement, TimelineElement } from "@/timeline";
import { waitAtMost } from "@/utils/abort";
import { replacedSubtitlePlacements } from "../replace-placement";

/** The unlocked subtitles (text with caption timing) of a track. */
const subtitlesOf = (elements: TimelineElement[]): TextElement[] =>
	elements.filter((element): element is TextElement => element.type === "text" && !!element.caption && !element.locked);

/** Whether the clip's menu offers Re-place subtitles: on a subtitle, on a track that is not locked. */
export function canReplaceSubtitles(element: TimelineElement, track: { locked?: boolean }): boolean {
	return element.type === "text" && !!element.caption && !track.locked;
}

export function ReplaceSubtitlesMenuItem({ element, track }: { element: TimelineElement; track: { id: string; locked?: boolean } }) {
	const editor = useEditor();
	const { t } = useI18n();
	if (!canReplaceSubtitles(element, track)) return null;

	const replace = async () => {
		const opened = editor.scenes.getActiveSceneOrNull();
		const lane = opened && [...opened.tracks.overlay, opened.tracks.main].find(({ id }) => id === track.id);
		if (!opened || !lane) return;
		// Measured in the fonts they show in, as the import does.
		const families = [...new Set(subtitlesOf(lane.elements).map(({ params }) => String(params.fontFamily ?? "")).filter(Boolean))];
		await waitAtMost(loadFonts({ families }), FONT_WAIT_MS);
		// Read again after the wait: the timeline may have changed meanwhile.
		const project = editor.project.getActiveOrNull();
		const scene = editor.scenes.getActiveSceneOrNull();
		const before = scene?.id === opened.id ? scene.tracks : null;
		const current = before && [...before.overlay, before.main].find(({ id }) => id === track.id);
		if (!project || !before || !current) return;
		const { moves, kept } = replacedSubtitlePlacements({
			elements: subtitlesOf(current.elements),
			canvasHeight: editor.project.getCanvasSize().height,
			ctx: getTextMeasurementContext(),
		});
		const keptNote = kept ? { description: t("captions.replaceKept", { count: kept }) } : undefined;
		if (!moves.length) {
			toast(t("captions.replaceNone"), keptNote);
			return;
		}
		const positionOf = new Map(moves.map(({ elementId, positionY }) => [elementId, positionY]));
		const withMoves = <T extends { id: string; elements: TimelineElement[] }>(lane: T): T =>
			lane.id !== track.id ? lane : {
				...lane,
				elements: lane.elements.map((clip) =>
					positionOf.has(clip.id) ? ({ ...clip, params: { ...clip.params, "transform.positionY": positionOf.get(clip.id)! } } as TimelineElement) : clip,
				),
			};
		const after = { ...before, main: withMoves(before.main), overlay: before.overlay.map(withMoves) };
		editor.command.execute({ command: new TracksSnapshotCommand({ before, after, ripples: false }) });
		toast.success(t("captions.replaced", { count: moves.length }), keptNote);
	};

	return (
		<ContextMenuItem
			icon={<HugeiconsIcon icon={ClosedCaptionIcon} />}
			onClick={(event: React.MouseEvent) => {
				event.stopPropagation();
				void replace();
			}}
		>
			{t("captions.replace")}
		</ContextMenuItem>
	);
}
