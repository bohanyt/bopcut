"use client";

import { useCallback, useMemo, useState, type ReactNode } from "react";
import { Section, SectionContent, SectionFields, SectionHeader, SectionTitle } from "@/components/section";
import { Switch } from "@/components/ui/switch";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { useEditor } from "@/editor/use-editor";
import { useI18n } from "@/i18n/provider";
import type { StaticMessageKey } from "@/i18n/translate";
import {
	REV_FIELDS,
	REV_PRESET_SETTINGS,
	REV_PRESETS,
	REV_TYPES,
	matchingRevPreset,
	readReverb,
	revFieldKey,
	revParamDefinition,
	reverbIsActive,
	writeReverb,
	type ReverbField,
	type ReverbPreset,
	type ReverbSettings,
	type ReverbType,
} from "@/media/audio-reverb";
import type { ParamValue } from "@/params";
import type { SceneTracks, TimelineElement } from "@/timeline";
import { cn } from "@/utils/ui";
import { PropertyParamField } from "./property-param-field";

const PRESET_LABELS: Record<ReverbPreset, StaticMessageKey> = {
	smallRoom: "properties.revPresetSmallRoom",
	bathroom: "properties.revPresetBathroom",
	vocalPlate: "properties.revPresetVocalPlate",
	concertHall: "properties.revPresetConcertHall",
	cathedral: "properties.revPresetCathedral",
};
const TYPE_LABELS: Record<ReverbType, { label: StaticMessageKey; hint: StaticMessageKey }> = {
	room: { label: "properties.revTypeRoom", hint: "properties.revTypeRoomHint" },
	hall: { label: "properties.revTypeHall", hint: "properties.revTypeHallHint" },
	plate: { label: "properties.revTypePlate", hint: "properties.revTypePlateHint" },
};
const SUFFIXES: Record<ReverbField, string> = { mix: "%", decay: "s", size: "%", tone: "", preDelay: "ms" };

/** The picture's width in seconds (the longest wait and decay), and how far down it goes. */
const PICTURE_SECONDS = 10.2;
const PICTURE_DB = 60;
const PICTURE_POINTS = 48;
const SECOND_MARKS = [1, 3, 6];
/** Across, the first moments get more room than the last ones: a wait of 20 ms shows beside a decay of 5 s. */
const across = (seconds: number) => 4 + 96 * Math.sqrt(Math.min(1, seconds / PICTURE_SECONDS));
const down = (gain: number) => (gain <= 0 ? 100 : Math.min(100, 8 + (92 * Math.max(0, -20 * Math.log10(gain))) / PICTURE_DB));

/** The sound itself as a bar's top, and the reverb as an area: after its wait, falling until it is gone. */
export function reverbPicture(settings: ReverbSettings): { dry: number; area: string } {
	const share = settings.mix / 100;
	const wait = settings.preDelay / 1000;
	const wet = Math.min(1, 2 * share);
	const points = Array.from({ length: PICTURE_POINTS + 1 }, (_, i) => {
		const seconds = (settings.decay * i) / PICTURE_POINTS;
		return `L${across(wait + seconds).toFixed(2)} ${down(wet * 10 ** ((-3 * seconds) / settings.decay)).toFixed(2)}`;
	});
	return { dry: down(Math.min(1, 2 - 2 * share)), area: `M${across(wait).toFixed(2)} 100 ${points.join(" ")} L${across(wait + settings.decay).toFixed(2)} 100 Z` };
}

function findElement(tracks: SceneTracks | null, id: string): TimelineElement | null {
	if (!tracks) return null;
	for (const track of [...tracks.overlay, tracks.main, ...tracks.audio]) {
		const found = track.elements.find((element) => element.id === id);
		if (found) return found;
	}
	return null;
}

/**
 * A clip's reverb: what it does in one line, presets to start from, the kind of place, a picture of how the sound
 * dies away in it, its settings and a switch to hear the clip without it. Each change is heard at once while the clip
 * plays. In the clip's effect chain, `controls` (its grip and menu) sit before the switch, and `open` unfolds it even
 * if it was folded before (just added).
 */
export function ReverbSection({ element, trackId, controls, open }: {
	element: TimelineElement;
	trackId: string;
	controls?: ReactNode;
	open?: boolean;
}) {
	const { t } = useI18n();
	const editor = useEditor();
	// The clip as preview shows it, so a drag in progress moves the picture too.
	const live = useEditor(useCallback((e) => findElement(e.timeline.getPreviewTracks(), element.id) ?? element, [element]));
	const params = "params" in live ? live.params : {};
	const settings = useMemo(() => readReverb(params), [params]);
	const name = t("properties.reverb");

	const preview = useCallback((patch: Record<string, ParamValue>) => {
		editor.timeline.previewElements({ updates: [{ trackId, elementId: element.id, updates: { params: patch } as Partial<TimelineElement> }] });
	}, [editor, trackId, element.id]);
	const commit = useCallback(() => editor.timeline.commitPreview(), [editor]);
	const apply = useCallback((patch: Record<string, ParamValue>) => {
		preview(patch);
		commit();
	}, [preview, commit]);

	const preset = settings.on ? matchingRevPreset(settings) : null;
	// Checked once: whether this page can run it in preview at all.
	const [previewable] = useState(() => editor.audio.canPreviewCompressor());
	const picture = useMemo(() => reverbPicture(settings), [settings]);

	return (
		<Section sectionKey={`${element.id}:audio:rev`} collapsible defaultOpen={reverbIsActive(settings)} forceOpen={open} className="border-t">
			<SectionHeader
				trailing={
					<>
						{controls}
						<Switch
							checked={settings.on}
							aria-label={t("properties.audioEffectOn", { name })}
							title={t("properties.audioEffectOnHint")}
							onCheckedChange={(checked) => apply(writeReverb({ on: checked }))}
						/>
					</>
				}
			>
				<SectionTitle>{name}</SectionTitle>
			</SectionHeader>
			<SectionContent>
				<SectionFields className={cn(!settings.on && "opacity-60")}>
					<p className="text-muted-foreground text-xs">{t("properties.reverbHint")}</p>
					<Select value={preset ?? ""} onValueChange={(next) => apply(writeReverb({ on: true, ...REV_PRESET_SETTINGS[next as ReverbPreset] }))}>
						<SelectTrigger className="w-full" aria-label={t("properties.compressorPreset")}>
							<SelectValue placeholder={t("properties.compressorCustom")} />
						</SelectTrigger>
						<SelectContent>
							{REV_PRESETS.map((option) => (
								<SelectItem key={option} value={option}>{t(PRESET_LABELS[option])}</SelectItem>
							))}
						</SelectContent>
					</Select>
					<ToggleGroup
						type="single"
						variant="outline"
						size="sm"
						className="w-full"
						aria-label={t("params.revType")}
						value={settings.type}
						onValueChange={(next) => {
							const type = REV_TYPES.find((option) => option === next);
							if (type && type !== settings.type) apply(writeReverb({ on: true, type }));
						}}
					>
						{REV_TYPES.map((type) => (
							<ToggleGroupItem key={type} value={type} className="flex-1" title={t(TYPE_LABELS[type].hint)} data-rev-type={type}>
								{t(TYPE_LABELS[type].label)}
							</ToggleGroupItem>
						))}
					</ToggleGroup>
					{!previewable && settings.on && (
						<p className="text-muted-foreground text-xs" data-reverb-unheard="">{t("properties.dynamicsNoPreview", { name })}</p>
					)}
					<div
						role="img"
						aria-label={t("properties.reverbPicture")}
						title={t("properties.reverbPictureHint")}
						className="bg-muted/40 relative h-20 overflow-hidden rounded-md border"
					>
						<svg className="absolute inset-0 size-full" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden>
							{SECOND_MARKS.map((seconds) => (
								<line key={seconds} x1={across(seconds)} x2={across(seconds)} y1={0} y2={100} className="stroke-border" strokeWidth={1} vectorEffect="non-scaling-stroke" />
							))}
							<path d={picture.area} className="fill-primary/25 stroke-primary" strokeWidth={1.5} vectorEffect="non-scaling-stroke" data-reverb-path="" />
							<line x1={2} x2={2} y1={picture.dry} y2={100} className="stroke-foreground" strokeWidth={3} vectorEffect="non-scaling-stroke" data-reverb-dry="" />
						</svg>
						{SECOND_MARKS.map((seconds) => (
							<span key={seconds} className="text-muted-foreground absolute top-1 pl-1 text-[10px] leading-none tabular-nums" style={{ left: `${across(seconds)}%` }} aria-hidden>
								{t("properties.reverbSeconds", { count: seconds })}
							</span>
						))}
					</div>
					<div className="grid grid-cols-2 gap-2">
						{REV_FIELDS.map((field) => {
							const param = revParamDefinition(revFieldKey(field));
							if (!param) return null;
							return (
								<div key={field}>
									<PropertyParamField
										param={param}
										value={settings[field]}
										suffix={SUFFIXES[field] || undefined}
										// A change turns it on, so what moves is heard.
										onPreview={(value) => preview(writeReverb({ on: true, [field]: Number(value) }))}
										onCommit={commit}
									/>
								</div>
							);
						})}
					</div>
				</SectionFields>
			</SectionContent>
		</Section>
	);
}
