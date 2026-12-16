"use client";

import { useState } from "react";
import { toast } from "sonner";
import { HugeiconsIcon } from "@hugeicons/react";
import { DashboardSpeed02Icon } from "@hugeicons/core-free-icons";
import { NumberField } from "@/components/ui/number-field";
import { usePropertyDraft } from "@/components/editor/panels/properties/hooks/use-property-draft";
import type { RetimeCounts } from "@/core/managers/timeline-manager";
import { useEditor } from "@/editor/use-editor";
import { useI18n } from "@/i18n/provider";
import { hasSpeedRamp } from "@/retime/curve";
import { clampRetimeRate, DEFAULT_RETIME_RATE, MAX_RETIME_RATE, MIN_RETIME_RATE } from "@/retime/rate";
import type { ElementRef, RetimeConfig, TimelineElement, TimelineTrack } from "@/timeline/types";
import { isSeparatedAudioOf, isSourceAudioSeparated } from "@/timeline/audio-separation";
import { isRetimableElement } from "@/timeline/element-utils";
import { isLockedElement } from "@/timeline/lock";
import { isTransitionPart } from "@/timeline/transition-link";
import { buildRetime, parseSpeedInput, rateToDisplay, SPEED_SCRUB_RANGES } from "./speed-input";

/**
 * The selected clips one speed changes: video and audio, not transition parts or locked clips. The
 * separated audio of a selected video (Extract audio) is left to the video, which moves it along, or
 * keeps it in sync when the video keeps its speed (locked, or no room for it).
 */
export function speedClips(selected: readonly { track: TimelineTrack; element: TimelineElement }[]): { trackId: string; element: TimelineElement }[] {
	const videos = selected.flatMap(({ element }) => element.type === "video" && isSourceAudioSeparated({ element }) ? [element] : []);
	return selected
		.filter(({ track, element }) => isRetimableElement(element) && !isTransitionPart(element) && !isLockedElement(track, element)
			&& !videos.some((video) => isSeparatedAudioOf({ audio: element, video })))
		.map(({ track, element }) => ({ trackId: track.id, element }));
}

/** The speed all `clips` share, or null when they differ (a speed ramp has no one speed to share). */
export function sharedRate(clips: readonly { element: TimelineElement }[]): number | null {
	if (clips.some(({ element }) => isRetimableElement(element) && hasSpeedRamp(element.retime))) return null;
	const rates = clips.map(({ element }) => clampRetimeRate({ rate: (isRetimableElement(element) && element.retime?.rate) || DEFAULT_RETIME_RATE }));
	return rates.every((rate) => rate === rates[0]) ? (rates[0] ?? null) : null;
}

/** Every clip at `rate` in place of its speed or its ramp, each keeping its own Pitch follows speed choice. */
export function speedUpdates({ clips, rate }: { clips: readonly { trackId: string; element: TimelineElement }[]; rate: number }): (ElementRef & { retime?: RetimeConfig })[] {
	return clips.map(({ trackId, element }) => ({
		trackId, elementId: element.id,
		retime: buildRetime({ rate, maintainPitch: isRetimableElement(element) && element.retime?.maintainPitch === true }),
	}));
}

/** The warnings for the clips a speed change left as they were. */
export function speedSkippedNotes({ counts: { overlap, locked }, t }: { counts: RetimeCounts; t: ReturnType<typeof useI18n>["t"] }): string[] {
	return [
		overlap ? t("properties.speedOverlapSome", { count: overlap }) : "",
		locked ? t("properties.speedLockedSome", { count: locked }) : "",
	].filter(Boolean);
}

/**
 * With several video or audio clips selected: one speed for all of them, typed or dragged, as one Undo
 * step. The field shows their speed when they share one, else "Mixed". Each clip keeps its own Pitch
 * follows speed choice; with Ripple, the clips after a clip move as it gets longer or shorter. Locked
 * clips keep theirs (the count leaves them out), and a clip that would overlap the next one keeps its
 * speed, with a message.
 */
export function MultiSpeedControl({ refs }: { refs: readonly ElementRef[] }) {
	const editor = useEditor();
	const { t } = useI18n();
	const clips = speedClips(editor.timeline.getElementsWithTracks({ elements: [...refs] }));
	const shared = sharedRate(clips);
	// The speed under the handle while it is dragged: the field follows it.
	const [dragged, setDragged] = useState<number | null>(null);
	const commit = (rate: number) => {
		const notes = speedSkippedNotes({ counts: editor.timeline.updateElementsRetime({ updates: speedUpdates({ clips, rate }) }), t });
		for (const note of notes) toast.warning(note);
	};
	const draft = usePropertyDraft({
		displayValue: shared === null ? "" : rateToDisplay({ rate: shared }),
		parse: (input) => parseSpeedInput({ input }),
		onPreview: (rate) => editor.timeline.previewElementsRetime({ updates: speedUpdates({ clips, rate }) }),
		onCommit: commit,
		onInvalid: () => editor.timeline.discardPreview(),
	});
	if (clips.length < 2) return null;

	const label = t("properties.speedAll", { count: clips.length });
	const shown = dragged !== null ? rateToDisplay({ rate: dragged }) : draft.displayValue;
	return (
		<div className="flex flex-col gap-1.5 px-4 pt-4" data-multi-speed="">
			<span className="text-muted-foreground text-xs">{label}</span>
			<NumberField
				icon={<HugeiconsIcon icon={DashboardSpeed02Icon} />}
				aria-label={label}
				handleLabel={t("properties.speedAllHandle")}
				value={shown}
				placeholder={shared === null ? t("properties.animationMixed") : undefined}
				// No "x" over the Mixed placeholder.
				suffix={shown ? "x" : undefined}
				scrubRanges={SPEED_SCRUB_RANGES}
				scrubClamp={{ min: MIN_RETIME_RATE, max: MAX_RETIME_RATE }}
				// "Mixed" shows no number: a drag starts from normal speed.
				scrubStart={DEFAULT_RETIME_RATE}
				onFocus={draft.onFocus}
				onChange={draft.onChange}
				onBlur={draft.onBlur}
				onKeyDown={draft.onKeyDown}
				onScrub={(value) => {
					setDragged(parseSpeedInput({ input: String(value) }));
					draft.scrubTo(value);
				}}
				onScrubEnd={() => {
					setDragged(null);
					draft.commitScrub();
				}}
				onScrubCancel={() => {
					setDragged(null);
					draft.cancelScrub();
				}}
				beginScrubGesture={editor.timeline.beginPreviewGesture}
				onReset={() => commit(DEFAULT_RETIME_RATE)}
				isDefault={shared === DEFAULT_RETIME_RATE}
			/>
		</div>
	);
}
