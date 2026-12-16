"use client";

import { useId } from "react";
import { isController } from "@/attach/controller";
import { Section, SectionContent, SectionField, SectionFields, SectionHeader, SectionTitle } from "@/components/section";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { useEditor } from "@/editor/use-editor";
import { useI18n } from "@/i18n/provider";
import { hasMotionBlur, SHUTTER_ANGLE, shutterAngleOf } from "@/rendering/motion-blur";
import { isSceneClip } from "@/space3d/scene-roles";
import { is3dText } from "@/text3d/params";
import type { ElementRef, TimelineElement } from "@/timeline";
import { isLockedElement } from "@/timeline/lock";
import { is3dScene } from "@/timeline/scene3d";
import { hasTransform } from "./multi-transform";

const ANGLES = [45, 90, SHUTTER_ANGLE.default, 270, SHUTTER_ANGLE.max];
const ANGLE_WORDS = { 45: "motionBlur.short", 180: "motionBlur.normal", 360: "motionBlur.long" } as const;

/** Why a clip's motion blur draws nothing: in a 3D scene, and for solid 3D text, it does not work yet. */
const in3d = (element: TimelineElement, in3dScene: boolean) => in3dScene || (element.type === "text" && is3dText(element));

type Clip = { trackId: string; element: TimelineElement };

/** Turns motion blur on or off for the clips, and sets how long the project's shutter is open once it is on. */
function MotionBlur({ clips, works, title, sectionKey }: { clips: readonly Clip[]; works: boolean; title: string; sectionKey?: string }) {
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
						<Switch checked={all} disabled={!works} aria-label={title} aria-describedby={works && !all ? undefined : why} onCheckedChange={turn} data-motion-blur />
					</div>
				}
			>
				<SectionTitle>{title}</SectionTitle>
			</SectionHeader>
			{!works ? (
				<SectionContent>
					<p id={why} role="note" className="text-muted-foreground text-xs">{t("motionBlur.not3d")}</p>
				</SectionContent>
			) : all && (
				<SectionContent>
					<SectionFields>
						<p id={why} className="text-muted-foreground text-xs">{t("motionBlur.help")}</p>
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

/** Motion blur in one clip's Transform tab; none for a controller, which shows nothing itself. */
export function MotionBlurSection({ element, trackId }: { element: TimelineElement; trackId: string }) {
	const { t } = useI18n();
	const in3dScene = useEditor((e) => is3dScene(e.scenes.getActiveSceneOrNull()));
	if (isController(element)) return null;
	return <MotionBlur clips={[{ trackId, element }]} works={!in3d(element, in3dScene)} title={t("params.motionBlur")} sectionKey={`${element.id}:motion-blur`} />;
}

/**
 * With several clips selected: motion blur for all of them it works on, as one Undo step. Locked clips keep
 * theirs (the count says how many change).
 */
export function MultiMotionBlur({ refs }: { refs: readonly ElementRef[] }) {
	const { t } = useI18n();
	const editor = useEditor();
	const in3dScene = is3dScene(editor.scenes.getActiveSceneOrNull());
	const clips = editor.timeline.getElementsWithTracks({ elements: [...refs] })
		.filter(({ track, element }) => hasTransform(element) && !isController(element) && !isSceneClip(element) && !isLockedElement(track, element) && !in3d(element, in3dScene))
		.map(({ track, element }) => ({ trackId: track.id, element }));
	if (clips.length < 2) return null;
	return <MotionBlur clips={clips} works title={t("motionBlur.clips", { count: clips.length })} />;
}
