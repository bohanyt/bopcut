"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Section, SectionContent, SectionFields, SectionHeader, SectionTitle } from "@/components/section";
import { Switch } from "@/components/ui/switch";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useEditor } from "@/editor/use-editor";
import { useI18n } from "@/i18n/provider";
import type { StaticMessageKey } from "@/i18n/translate";
import {
	DYNAMICS_SPECS,
	dynamicsIsActive,
	dynamicsParamDefinition,
	matchingDynamicsPreset,
	readDynamics,
	writeDynamics,
	type DynamicsFx,
} from "@/media/audio-dynamics";
import type { ParamValue } from "@/params";
import type { SceneTracks, TimelineElement } from "@/timeline";
import { cn } from "@/utils/ui";
import { PropertyParamField } from "./property-param-field";
import { formatDb } from "./equalizer-view";
import { GRAPH_MIN_DB, REDUCTION_METER_DB, levelToX, meterFall } from "./compressor-view";
import { useLive } from "./compressor-section";

const TITLES: Record<DynamicsFx, StaticMessageKey> = {
	gate: "properties.noiseGate",
	deess: "properties.deEsser",
	limit: "properties.limiter",
};
const HINTS: Record<DynamicsFx, StaticMessageKey> = {
	gate: "properties.noiseGateHint",
	deess: "properties.deEsserHint",
	limit: "properties.limiterHint",
};
/** The meter of what it hears, and the setting its line marks. */
const METERS: Record<DynamicsFx, { label: StaticMessageKey; hint: StaticMessageKey; line: string }> = {
	gate: { label: "properties.gateMeter", hint: "properties.gateMeterHint", line: "threshold" },
	deess: { label: "properties.deEsserMeter", hint: "properties.deEsserMeterHint", line: "threshold" },
	limit: { label: "properties.limiterMeter", hint: "properties.limiterMeterHint", line: "ceiling" },
};
export const DYNAMICS_PRESET_LABELS: Record<DynamicsFx, Record<string, StaticMessageKey>> = {
	gate: {
		softenRoom: "properties.gatePresetSoftenRoom",
		quietRoom: "properties.gatePresetQuietRoom",
		silenceGaps: "properties.gatePresetSilenceGaps",
	},
	deess: {
		deeperVoice: "properties.deessPresetDeeperVoice",
		higherVoice: "properties.deessPresetHigherVoice",
		gentle: "properties.deessPresetGentle",
		strong: "properties.deessPresetStrong",
	},
	limit: {
		catchPeaks: "properties.limitPresetCatchPeaks",
		headroom: "properties.limitPresetHeadroom",
		smooth: "properties.limitPresetSmooth",
	},
};
/** A gate turned down at least this far (dB) shows as closed. */
const GATE_CLOSED_DB = 1;

export function dynamicsNameKey(fx: DynamicsFx): StaticMessageKey {
	return TITLES[fx];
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
 * A clip's noise gate, de-esser or limiter: what it does in one line, presets to start from, a meter of
 * what it hears (with its threshold or ceiling as a line) and how far it turns the sound down, its
 * settings, and a switch to hear the clip without it. Each change is heard at once while the clip
 * plays. In the clip's effect chain, `controls` (its grip and menu) sit before the switch, and `open`
 * unfolds it even if it was folded before (just added).
 */
export function DynamicsSection({ fx, element, trackId, controls, open }: {
	fx: DynamicsFx;
	element: TimelineElement;
	trackId: string;
	controls?: ReactNode;
	open?: boolean;
}) {
	const { t } = useI18n();
	const editor = useEditor();
	// The clip as preview shows it, so a drag in progress moves the meter's line too.
	const live = useEditor(useCallback((e) => findElement(e.timeline.getPreviewTracks(), element.id) ?? element, [element]));
	const params = "params" in live ? live.params : {};
	const settings = useMemo(() => readDynamics(fx, params), [fx, params]);
	const spec = DYNAMICS_SPECS[fx];
	const name = t(TITLES[fx]);

	const preview = useCallback((patch: Record<string, ParamValue>) => {
		editor.timeline.previewElements({ updates: [{ trackId, elementId: element.id, updates: { params: patch } as Partial<TimelineElement> }] });
	}, [editor, trackId, element.id]);
	const commit = useCallback(() => editor.timeline.commitPreview(), [editor]);
	const apply = useCallback((patch: Record<string, ParamValue>) => {
		preview(patch);
		commit();
	}, [preview, commit]);

	const preset = settings.on ? matchingDynamicsPreset(fx, settings) : null;
	const presets = Object.keys(spec.presets);
	// Checked once: whether this page can run it in preview at all.
	const [previewable] = useState(() => editor.audio.canPreviewCompressor());

	return (
		<Section sectionKey={`${element.id}:audio:${fx}`} collapsible defaultOpen={dynamicsIsActive(fx, settings)} forceOpen={open} className="border-t">
			<SectionHeader
				trailing={
					<>
						{controls}
						<Switch
							checked={settings.on}
							aria-label={t("properties.audioEffectOn", { name })}
							title={t("properties.audioEffectOnHint")}
							onCheckedChange={(checked) => apply(writeDynamics(fx, { on: checked }))}
						/>
					</>
				}
			>
				<SectionTitle>{name}</SectionTitle>
			</SectionHeader>
			<SectionContent>
				<SectionFields className={cn(!settings.on && "opacity-60")}>
					<p className="text-muted-foreground text-xs">{t(HINTS[fx])}</p>
					<Select value={preset ?? ""} onValueChange={(next) => apply(writeDynamics(fx, { on: true, values: spec.presets[next] }))}>
						<SelectTrigger className="w-full" aria-label={t("properties.compressorPreset")}>
							<SelectValue placeholder={t("properties.compressorCustom")} />
						</SelectTrigger>
						<SelectContent>
							{presets.map((option) => (
								<SelectItem key={option} value={option}>{t(DYNAMICS_PRESET_LABELS[fx][option])}</SelectItem>
							))}
						</SelectContent>
					</Select>
					{!previewable && settings.on && (
						<p className="text-muted-foreground text-xs" data-dynamics-unheard="">{t("properties.dynamicsNoPreview", { name })}</p>
					)}
					<DynamicsMeter fx={fx} elementId={element.id} line={settings.values[METERS[fx].line] ?? 0} active={settings.on} />
					<div className="grid grid-cols-2 gap-2">
						{spec.fields.map((field, index) => {
							const param = dynamicsParamDefinition(field.key);
							if (!param) return null;
							// An odd last field takes the whole row.
							const wide = index === spec.fields.length - 1 && spec.fields.length % 2 === 1;
							return (
								<div key={field.key} className={cn(wide && "col-span-2")}>
									<PropertyParamField
										param={param}
										value={settings.values[field.name] ?? field.fallback}
										suffix={field.suffix}
										// A change turns it on, so what moves is heard.
										onPreview={(value) => preview(writeDynamics(fx, { on: true, values: { [field.name]: Number(value) } }))}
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

/**
 * Two bars while the clip plays: what it hears, with its threshold (or ceiling) as a line, and how far
 * it turns the sound down right now, in numbers too; a gate also says whether it is open.
 */
function DynamicsMeter({ fx, elementId, line, active }: { fx: DynamicsFx; elementId: string; line: number; active: boolean }) {
	const { t } = useI18n();
	const editor = useEditor();
	const rootRef = useRef<HTMLDivElement>(null);
	const levelRef = useRef<HTMLDivElement>(null);
	const reductionRef = useRef<HTMLDivElement>(null);
	const textRef = useRef<HTMLSpanElement>(null);
	const live = useLive(rootRef);
	const meter = METERS[fx];
	const words = useMemo(() => fx === "gate" ? { open: t("properties.gateOpen"), closed: t("properties.gateClosed") } : null, [fx, t]);

	useEffect(() => {
		const level = levelRef.current;
		const reduction = reductionRef.current;
		const text = textRef.current;
		if (!level || !reduction || !text || !live || !active) return;
		let frame = 0;
		let last = performance.now();
		// Shown values, in dB: the level it hears and the reduction's depth (0 or more).
		let shownLevel = GRAPH_MIN_DB;
		let depth = 0;
		const draw = (now: number) => {
			frame = requestAnimationFrame(draw);
			const ms = now - last;
			last = now;
			const reading = editor.audio.clipDynamicsReading(elementId, fx);
			shownLevel = meterFall({ shown: shownLevel, reading: reading?.level ?? GRAPH_MIN_DB, ms });
			depth = meterFall({ shown: depth, reading: reading ? -reading.reduction : 0, ms });
			level.style.width = `${levelToX(shownLevel) * 100}%`;
			reduction.style.width = `${Math.min(depth / REDUCTION_METER_DB, 1) * 100}%`;
			const amount = depth >= 0.05 ? formatDb(-depth) : "0 dB";
			text.textContent = words ? (depth >= GATE_CLOSED_DB ? `${words.closed} ${amount}` : words.open) : amount;
		};
		frame = requestAnimationFrame(draw);
		return () => {
			cancelAnimationFrame(frame);
			level.style.width = "0%";
			reduction.style.width = "0%";
			text.textContent = "";
		};
	}, [editor, elementId, fx, live, active, words]);

	return (
		<div ref={rootRef} className={cn("flex flex-col gap-1.5", !active && "opacity-60")} data-dynamics-meter={fx}>
			<div className="flex items-center gap-2" title={t(meter.hint)}>
				<span className="text-muted-foreground w-20 shrink-0 truncate text-xs">{t(meter.label)}</span>
				<div className="bg-muted relative h-2.5 flex-1 overflow-hidden rounded-sm">
					<div ref={levelRef} className="absolute inset-y-0 left-0 bg-emerald-500" style={{ width: "0%" }} />
					<div className="bg-foreground/70 absolute inset-y-0 w-px" style={{ left: `${levelToX(line) * 100}%` }} data-dynamics-line="" />
				</div>
				<span className="w-20 shrink-0" aria-hidden />
			</div>
			<div className="flex items-center gap-2" title={t("properties.compressorReductionHint")}>
				<span className="text-muted-foreground w-20 shrink-0 truncate text-xs">{t("properties.dynamicsReduction")}</span>
				<div className="bg-muted relative h-2.5 flex-1 overflow-hidden rounded-sm">
					<div ref={reductionRef} className="absolute inset-y-0 left-0 bg-amber-500" style={{ width: "0%" }} />
				</div>
				<span ref={textRef} className="text-muted-foreground w-20 shrink-0 truncate text-right text-[10px] tabular-nums" aria-hidden />
			</div>
		</div>
	);
}
