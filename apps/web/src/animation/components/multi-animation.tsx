"use client";

import { useEditor } from "@/editor/use-editor";
import { useI18n } from "@/i18n/provider";
import { SectionField } from "@/components/section";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { ANIMATION_IN_TYPES, ANIMATION_OUT_TYPES, applyAnimationPresets, readAnimationPresets, TEXT_ONLY_PRESETS, type AnimationPresetRequest } from "@/animation/presets";
import { PRESET_LABELS } from "@/animation/components/animation-tab";
import { WhileShownSelect } from "@/components/editor/panels/properties/rules/while-shown-field";
import type { ElementRef, TimelineElement } from "@/timeline/types";
import type { ElementUpdate } from "@/timeline/update-pipeline";
import { isLockedElement } from "@/timeline/lock";
import { isTransitionPart } from "@/timeline/transition-link";

type Side = "in" | "out";

/**
 * Clips an animation preset can go on: visual ones (not sound or effect clips), and not transition parts,
 * which follow the clip they lead into.
 */
export const isAnimatable = (element: TimelineElement) =>
	element.type !== "audio" && element.type !== "effect" && !isTransitionPart(element);

/** Each side's preset when every clip has the same one ("none" when none has one), else "mixed". */
export function sharedPresets(elements: readonly TimelineElement[]): Record<Side, string> {
	const sides = elements.map((element) => readAnimationPresets(element));
	const shared = (side: Side) => {
		const types = new Set(sides.map((presets) => presets[side]?.type ?? "none"));
		return types.size === 1 ? [...types][0] : "mixed";
	};
	return { in: shared("in"), out: shared("out") };
}

/** The presets one side offers for these clips: the text ones (typewriter, letters…) only when every clip is text. */
export function offeredPresets({ side, elements }: { side: Side; elements: readonly TimelineElement[] }): string[] {
	const allText = elements.every((element) => element.type === "text");
	return ["none", ...(side === "in" ? ANIMATION_IN_TYPES : ANIMATION_OUT_TYPES).filter((type) => !TEXT_ONLY_PRESETS.has(type) || allText)];
}

/**
 * The updates that give every clip `type` on `side`, leaving the other side and the rest of each clip's
 * params as they were. A clip that already has `type` there keeps its length; the others get the preset's
 * own length. A clip that cannot take it is left out.
 */
export function presetUpdates({ clips, side, type }: {
	clips: readonly { trackId: string; element: TimelineElement }[];
	side: Side;
	type: string;
}): ElementUpdate[] {
	return clips.flatMap(({ trackId, element }) => {
		const current = readAnimationPresets(element)[side];
		const duration = type !== "none" && current?.type === type ? current.duration : undefined;
		const request = { [side]: { type, ...(duration === undefined ? {} : { duration }) } } as AnimationPresetRequest;
		try {
			return [{ trackId, elementId: element.id, patch: { params: applyAnimationPresets(element, request).params } }];
		} catch {
			// applyAnimationPresets throws only for a request this clip cannot take (a text preset on a
			// non-text clip, or a stored length out of range): that clip keeps what it has.
			return [];
		}
	});
}

/**
 * With several clips selected: one in and one out animation for all the visual ones, and one movement while
 * they show, each as one Undo step.
 * Locked clips keep theirs (the count says how many change). A side the clips do not share reads "Mixed".
 */
export function MultiAnimationSection({ refs }: { refs: readonly ElementRef[] }) {
	const editor = useEditor();
	const { t } = useI18n();
	const clips = editor.timeline.getElementsWithTracks({ elements: [...refs] })
		.filter(({ track, element }) => isAnimatable(element) && !isLockedElement(track, element))
		.map(({ track, element }) => ({ trackId: track.id, element }));
	if (clips.length < 2) return null;
	const elements = clips.map(({ element }) => element);
	const shared = sharedPresets(elements);
	const apply = (side: Side, type: string) => {
		const updates = presetUpdates({ clips, side, type });
		if (updates.length) editor.timeline.updateElements({ updates });
	};
	const sideField = (side: Side) => {
		const label = side === "in" ? t("properties.animationIn") : t("properties.animationOut");
		return (
			<SectionField label={label}>
				<Select value={shared[side] === "mixed" ? "" : shared[side]} onValueChange={(next) => apply(side, next)}>
					<SelectTrigger className="w-full" aria-label={label}>
						<SelectValue placeholder={t("properties.animationMixed")} />
					</SelectTrigger>
					<SelectContent>
						{offeredPresets({ side, elements }).map((option) => (
							<SelectItem key={option} value={option}>
								{t(PRESET_LABELS[option] ?? "params.none")}
							</SelectItem>
						))}
					</SelectContent>
				</Select>
			</SectionField>
		);
	};
	return (
		<div className="flex flex-col gap-3 px-4 pt-4" data-multi-animation="">
			<span className="text-muted-foreground text-xs">{t("properties.animationAll", { count: clips.length })}</span>
			{sideField("in")}
			<WhileShownSelect clips={clips} />
			{sideField("out")}
		</div>
	);
}
