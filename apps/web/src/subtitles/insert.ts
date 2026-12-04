import type { EditorCore } from "@/core";
import { TracksSnapshotCommand } from "@/commands";
import { buildEmptyTrack } from "@/timeline/placement";
import { generateUUID } from "@/utils/id";
import { mediaTimeFromSeconds } from "@/wasm";
import { FONT_WAIT_MS, loadFonts } from "@/fonts/google-fonts";
import { waitAtMost } from "@/utils/abort";
import { buildSubtitleTextElement, createSubtitleMeasurementContext, styleSubtitleTextElement } from "./build-subtitle-text-element";
import { getDefaultTextPreset, loadDefaultTextPreset } from "@/text/default-preset";
import type { SubtitleCue } from "./types";

/**
 * Reads the default text preset when a cue has no style of its own (it takes that preset), then loads
 * the fonts the cues are set in, waiting at most FONT_WAIT_MS each. Each cue is placed by measuring its
 * lines in its font: measured in a fallback font that wraps differently, it sits a line off once its
 * font loads.
 */
export async function loadSubtitleFonts(captions: SubtitleCue[]): Promise<void> {
	if (captions.some((caption) => !caption.style)) await waitAtMost(loadDefaultTextPreset(), FONT_WAIT_MS);
	const preset = getDefaultTextPreset();
	const families = new Set(captions.flatMap((caption) => caption.style?.fontFamily ?? []));
	if (preset && typeof preset.style.fontFamily === "string" && captions.some((caption) => !caption.style)) {
		families.add(preset.style.fontFamily);
	}
	await waitAtMost(loadFonts({ families: [...families] }), FONT_WAIT_MS);
}

export function insertCaptionChunksAsTextTrack({
	editor,
	captions,
}: {
	editor: EditorCore;
	captions: SubtitleCue[];
}): string | null {
	if (captions.length === 0) {
		return null;
	}

	const canvasSize = editor.project.getActive().settings.canvasSize;
	const ctx = createSubtitleMeasurementContext();
	// Clips on one track cannot overlap. Rolling captions overlap the next cue a little: such a cue
	// ends where the next one starts, before its words are spread. Cues that start together (two
	// speakers) cannot be shortened that way and go to another track below.
	const cues = captions
		.map((caption, index) => ({ caption, index }))
		.filter(({ caption }) => caption.text)
		.sort((a, b) => a.caption.startTime - b.caption.startTime || a.index - b.index);
	const fitted = cues.map(({ caption, index }, at) => {
		const next = cues.slice(at + 1).find((cue) => cue.caption.startTime > caption.startTime)?.caption;
		const end = caption.startTime + caption.duration;
		return { index, caption: next && next.startTime < end ? { ...caption, duration: next.startTime - caption.startTime } : caption };
	});
	// Cues without a style of their own (generated, SRT, VTT) take the default text preset (#6); a styled
	// file (ASS) keeps its styles.
	const preset = getDefaultTextPreset();
	const elements = fitted
		.map(({ caption, index }) => {
			const built = buildSubtitleTextElement({ index, caption, canvasSize, ctx });
			const element = preset && !caption.style ? styleSubtitleTextElement({ element: built, preset, canvasSize, ctx }) : built;
			return { ...element, id: generateUUID() };
		})
		.sort((a, b) => a.startTime - b.startTime);
	const textTrack = () => buildEmptyTrack({ id: generateUUID(), type: "text" });
	const tracks: { track: ReturnType<typeof textTrack>; end: number }[] = [];
	let last: { trackId: string; elementId: string } | undefined;
	for (const element of elements) {
		let lane = tracks.find(({ end }) => end <= element.startTime);
		if (!lane) {
			lane = { track: textTrack(), end: 0 };
			tracks.push(lane);
		}
		lane.track.elements.push(element);
		lane.end = element.startTime + element.duration;
		last = { trackId: lane.track.id, elementId: element.id };
	}
	if (tracks.length === 0) tracks.push({ track: textTrack(), end: 0 });

	const before = editor.scenes.getActiveScene().tracks;
	const after = { ...before, overlay: [...tracks.map(({ track }) => track), ...before.overlay] };
	editor.command.execute({
		command: new TracksSnapshotCommand({
			before,
			after,
			selectedElements: last ? [last] : undefined,
		}),
	});

	return tracks[0].track.id;
}

/**
 * True when every cue is already a text clip in the active scene: the same words starting at the same
 * time. Importing the same file twice would otherwise stack a second, identical text track.
 */
export function captionsAlreadyOnTimeline({
	editor,
	captions,
}: {
	editor: EditorCore;
	captions: SubtitleCue[];
}): boolean {
	const cues = captions.filter((caption) => caption.text.trim());
	if (cues.length === 0) return false;
	const key = ({ startTime, text }: { startTime: number; text: string }) => `${startTime} ${text.trim().replace(/\s+/g, " ")}`;
	const present = new Set<string>();
	for (const track of editor.scenes.getActiveScene().tracks.overlay) {
		if (track.type !== "text") continue;
		for (const element of track.elements) {
			present.add(key({ startTime: element.startTime, text: String(element.params.content ?? "") }));
		}
	}
	return cues.every((caption) => present.has(key({ startTime: mediaTimeFromSeconds({ seconds: caption.startTime }), text: caption.text })));
}
