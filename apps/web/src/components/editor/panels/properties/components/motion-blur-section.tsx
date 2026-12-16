"use client";

import { useId } from "react";
import { isController } from "@/attach/controller";
import { Section, SectionContent, SectionField, SectionFields, SectionHeader, SectionTitle } from "@/components/section";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { useEditor } from "@/editor/use-editor";
import { useI18n } from "@/i18n/provider";
import type { StaticMessageKey } from "@/i18n/translate";
import { hasMotionBlur, SHUTTER_ANGLE, shutterAngleOf } from "@/rendering/motion-blur";
import { isSceneClip } from "@/space3d/scene-roles";
import type { ElementRef, TimelineElement } from "@/timeline";
import { isLockedElement } from "@/timeline/lock";
import { hasTransform } from "./multi-transform";

const ANGLES = [45, 90, SHUTTER_ANGLE.default, 270, SHUTTER_ANGLE.max];
const ANGLE_WORDS = { 45: "motionBlur.short", 180: "motionBlur.normal", 360: "motionBlur.long" } as const;

type Clip = { trackId: string; element: TimelineElement };

/** Turns motion blur on or off for the clips, and sets how long the project's shutter is open once it is on. */
function MotionBlur({ clips, title, help = "motionBlur.help", sectionKey }: { clips: readonly Clip[]; title: string; help?: StaticMessageKey; sectionKey?: string }) {
	const { t } = useI18n();
	const editor = useEditor();
	const why = useId();
	const angle = useEditor((e) => shutterAngleOf(e.project.getActive().settings));
	const on = clips.filter(({ element }) => hasMotionBlur(element.params)).length;
	const all = on === clips.length;
	const mixed = on > 0 && !all;
	const turn = (motionBlur: boolean) => editor.timeline.updateElements({
		updates: clips
			.filter(({ element }) => hasMotionBlur(element.params) !== motionBlur)
			.map(({ trackId, element }) => ({ trackId, elementId: element.id, patch: { params: { motionBlur } } })),
	});
	const angles = ANGLES.includes(angle) ? ANGLES : [...ANGLES, angle].sort((a, b) => a - b);
	const name = (value: number) => {
		const word = ANGLE_WORDS[value as keyof typeof ANGLE_WORDS];
		return word ? `${value}° · ${t(word)}` : `${value}°`;
	};
	return (
		<Section sectionKey={sectionKey}>
			<SectionHeader
				actions={
					<div className="flex items-center gap-2">
						{mixed && <span className="text-muted-foreground text-xs">{t("properties.animationMixed")}</span>}
						<Switch checked={all} aria-label={title} aria-describedby={all ? why : undefined} onCheckedChange={turn} data-motion-blur />
					</div>
				}
			>
				<SectionTitle>{title}</SectionTitle>
			</SectionHeader>
			{all && (
				<SectionContent>
					<SectionFields>
						<p id={why} className="text-muted-foreground text-xs">{t(help)}</p>
						<SectionField label={t("motionBlur.shutterAngle")}>
							<Select value={String(angle)} onValueChange={(value) => { if (Number(value) !== angle) editor.project.updateSettings({ settings: { shutterAngle: Number(value) } }); }}>
								<SelectTrigger className="w-full" aria-label={t("motionBlur.shutterAngle")} data-shutter-angle>
									<SelectValue>{name(angle)}</SelectValue>
								</SelectTrigger>
								<SelectContent>
									{angles.map((value) => <SelectItem key={value} value={String(value)}>{name(value)}</SelectItem>)}
								</SelectContent>
							</Select>
							<p className="text-muted-foreground text-xs">{t("motionBlur.wholeProject")}</p>
						</SectionField>
					</SectionFields>
				</SectionContent>
			)}
		</Section>
	);
}

/** Motion blur of one clip; none for a controller, which shows nothing itself. `help`: what it blurs, for another than a usual clip. */
export function MotionBlurSection({ element, trackId, help }: { element: TimelineElement; trackId: string; help?: StaticMessageKey }) {
	const { t } = useI18n();
	if (isController(element)) return null;
	return <MotionBlur clips={[{ trackId, element }]} title={t("params.motionBlur")} help={help} sectionKey={`${element.id}:motion-blur`} />;
}

/**
 * With several clips selected: motion blur for all of them that can have it, as one Undo step. Locked clips keep
 * theirs (the count says how many change).
 */
export function MultiMotionBlur({ refs }: { refs: readonly ElementRef[] }) {
	const { t } = useI18n();
	const editor = useEditor();
	const clips = editor.timeline.getElementsWithTracks({ elements: [...refs] })
		.filter(({ track, element }) => hasTransform(element) && !isController(element) && !isSceneClip(element) && !isLockedElement(track, element))
		.map(({ track, element }) => ({ trackId: track.id, element }));
	if (clips.length < 2) return null;
	return <MotionBlur clips={clips} title={t("motionBlur.clips", { count: clips.length })} />;
}
