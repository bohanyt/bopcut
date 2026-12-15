import type { EditorCore } from "@/core";
import { TracksSnapshotCommand } from "@/commands";
import { buildEmptyTrack } from "@/timeline/placement";
import { generateUUID } from "@/utils/id";
import { mediaTimeFromSeconds } from "@/wasm";
import { FONT_WAIT_MS, loadFonts } from "@/fonts/google-fonts";
import { waitAtMost } from "@/utils/abort";
import { buildSubtitleTextElement, createSubtitleMeasurementContext, styleSubtitleTextElement } from "./build-subtitle-text-element";
import { getDefaultTextPreset, refreshDefaultTextPreset } from "@/text/default-preset";
import type { TextStylePreset } from "@/text/presets";
import type { SubtitleCue } from "./types";

/**
 * Loads the fonts the cues are set in, waiting at most FONT_WAIT_MS each, and returns the text preset
 * the cues without a style of their own take, its font loaded too: `chosen`, the Captions panel's caption
 * style (#1723), else the default one (#6; null for none).
 * Each cue is placed by measuring its lines in its font: measured in a fallback font that wraps
 * differently, it sits a line off once its font loads. Pass the preset on to the insert, so the cues
 * are set in the one whose font was loaded.
 */
export async function loadSubtitleFonts(captions: SubtitleCue[], chosen?: TextStylePreset | null): Promise<TextStylePreset | null> {
	const unstyled = captions.some((caption) => !caption.style);
	// Read again: a default changed elsewhere since the panel opened applies (#1167).
	if (unstyled && !chosen) await waitAtMost(refreshDefaultTextPreset(), FONT_WAIT_MS);
	const preset = unstyled ? (chosen ?? getDefaultTextPreset()) : null;
	const families = new Set(captions.flatMap((caption) => caption.style?.fontFamily ?? []));
	if (typeof preset?.style.fontFamily === "string" && preset.style.fontFamily) families.add(preset.style.fontFamily);
	await waitAtMost(loadFonts({ families: [...families] }), FONT_WAIT_MS);
	return preset;
}

export function insertCaptionChunksAsTextTrack({
	editor,
	captions,
	preset,
}: {
	editor: EditorCore;
	captions: SubtitleCue[];
	/** The text preset the cues without a style of their own take, as `loadSubtitleFonts` returned it. */
	preset?: TextStylePreset | null;
}): string | null {
	if (captions.length === 0) {
		return null;
	}

	const canvasSize = editor.project.getCanvasSize();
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
	const elements = fitted
		.map(({ caption, index }) => {
			const built = buildSubtitleTextElement({ index, caption, canvasSize, ctx });
			const element = preset && !caption.style ? styleSubtitleTextElement({ element: built, preset, canvasSize, ctx }) : built;
			return { ...element, id: generateUUID(), ...(caption.captionOf && { captionOf: caption.captionOf }) };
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
