"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Section, SectionContent, SectionFields, SectionHeader, SectionTitle } from "@/components/section";
import { Switch } from "@/components/ui/switch";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { useEditor } from "@/editor/use-editor";
import { useI18n } from "@/i18n/provider";
import type { StaticMessageKey } from "@/i18n/translate";
import {
	SAT_FIELDS,
	SAT_PRESET_SETTINGS,
	SAT_PRESETS,
	SAT_STYLES,
	matchingSatPreset,
	readSaturation,
	satFieldKey,
	satParamDefinition,
	saturationIsActive,
	saturationTransfer,
	writeSaturation,
	type SaturationField,
	type SaturationPreset,
	type SaturationStyle,
} from "@/media/audio-saturation";
import type { ParamValue } from "@/params";
import type { SceneTracks, TimelineElement } from "@/timeline";
import { cn } from "@/utils/ui";
import { PropertyParamField } from "./property-param-field";
import { formatDb } from "./equalizer-view";
import { GRAPH_MIN_DB, levelToX, meterFall } from "./compressor-view";
import { useLive } from "./compressor-section";

const PRESET_LABELS: Record<SaturationPreset, StaticMessageKey> = {
	warmVoice: "properties.satPresetWarmVoice",
	tapeGlue: "properties.satPresetTapeGlue",
	crunchy: "properties.satPresetCrunchy",
	loFi: "properties.satPresetLoFi",
};
const STYLE_LABELS: Record<SaturationStyle, { label: StaticMessageKey; hint: StaticMessageKey }> = {
	tape: { label: "properties.satStyleTape", hint: "properties.satStyleTapeHint" },
	tube: { label: "properties.satStyleTube", hint: "properties.satStyleTubeHint" },
	hard: { label: "properties.satStyleHard", hint: "properties.satStyleHardHint" },
};
const SUFFIXES: Record<SaturationField, string> = { drive: "dB", tone: "", mix: "%", output: "dB" };

const CURVE_POINTS = 96;
/** The graph's reach: full level is ±1, with room above for a raised output. */
const GRAPH_REACH = 1.25;

function findElement(tracks: SceneTracks | null, id: string): TimelineElement | null {
	if (!tracks) return null;
	for (const track of [...tracks.overlay, tracks.main, ...tracks.audio]) {
		const found = track.elements.find((element) => element.id === id);
		if (found) return found;
	}
	return null;
}

/**
 * A clip's saturation: what it does in one line, presets to start from, its style, its curve (the
 * sound in across, out up, full level at the edges' inner lines), meters of the level in and out while
 * the clip plays, its settings and a switch to hear the clip without it. Each change is heard at once
 * while the clip plays. In the clip's effect chain, `controls` (its grip and menu) sit before the
 * switch, and `open` unfolds it even if it was folded before (just added).
 */
export function SaturationSection({ element, trackId, controls, open }: {
	element: TimelineElement;
	trackId: string;
	controls?: ReactNode;
	open?: boolean;
}) {
	const { t } = useI18n();
	const editor = useEditor();
	// The clip as preview shows it, so a drag in progress moves the curve too.
	const live = useEditor(useCallback((e) => findElement(e.timeline.getPreviewTracks(), element.id) ?? element, [element]));
	const params = "params" in live ? live.params : {};
	const settings = useMemo(() => readSaturation(params), [params]);
	const name = t("properties.saturation");

	const preview = useCallback((patch: Record<string, ParamValue>) => {
		editor.timeline.previewElements({ updates: [{ trackId, elementId: element.id, updates: { params: patch } as Partial<TimelineElement> }] });
	}, [editor, trackId, element.id]);
	const commit = useCallback(() => editor.timeline.commitPreview(), [editor]);
	const apply = useCallback((patch: Record<string, ParamValue>) => {
		preview(patch);
		commit();
	}, [preview, commit]);

	const preset = settings.on ? matchingSatPreset(settings) : null;
	// Checked once: whether this page can run it in preview at all.
	const [previewable] = useState(() => editor.audio.canPreviewCompressor());
	const curve = useMemo(() => {
		const toX = (x: number) => ((x / GRAPH_REACH + 1) / 2) * 100;
		const toY = (y: number) => ((1 - Math.max(-GRAPH_REACH, Math.min(GRAPH_REACH, y)) / GRAPH_REACH) / 2) * 100;
		return Array.from({ length: CURVE_POINTS + 1 }, (_, i) => {
			const x = -GRAPH_REACH + (2 * GRAPH_REACH * i) / CURVE_POINTS;
			return `${i === 0 ? "M" : "L"}${toX(x).toFixed(2)} ${toY(saturationTransfer(settings, x)).toFixed(2)}`;
		}).join(" ");
	}, [settings]);
	const fullLevel = ((1 / GRAPH_REACH + 1) / 2) * 100;

	return (
		<Section sectionKey={`${element.id}:audio:sat`} collapsible defaultOpen={saturationIsActive(settings)} forceOpen={open} className="border-t">
			<SectionHeader
				trailing={
					<>
						{controls}
						<Switch
							checked={settings.on}
							aria-label={t("properties.audioEffectOn", { name })}
							title={t("properties.audioEffectOnHint")}
							onCheckedChange={(checked) => apply(writeSaturation({ on: checked }))}
						/>
					</>
				}
			>
				<SectionTitle>{name}</SectionTitle>
			</SectionHeader>
			<SectionContent>
				<SectionFields className={cn(!settings.on && "opacity-60")}>
					<p className="text-muted-foreground text-xs">{t("properties.saturationHint")}</p>
					<Select value={preset ?? ""} onValueChange={(next) => apply(writeSaturation({ on: true, ...SAT_PRESET_SETTINGS[next as SaturationPreset] }))}>
						<SelectTrigger className="w-full" aria-label={t("properties.compressorPreset")}>
							<SelectValue placeholder={t("properties.compressorCustom")} />
						</SelectTrigger>
						<SelectContent>
							{SAT_PRESETS.map((option) => (
								<SelectItem key={option} value={option}>{t(PRESET_LABELS[option])}</SelectItem>
							))}
						</SelectContent>
					</Select>
					<ToggleGroup
						type="single"
						variant="outline"
						size="sm"
						className="w-full"
						aria-label={t("params.satStyle")}
						value={settings.style}
						onValueChange={(next) => {
							const style = SAT_STYLES.find((option) => option === next);
							if (style && style !== settings.style) apply(writeSaturation({ on: true, style }));
						}}
					>
						{SAT_STYLES.map((style) => (
							<ToggleGroupItem key={style} value={style} className="flex-1" title={t(STYLE_LABELS[style].hint)} data-sat-style={style}>
								{t(STYLE_LABELS[style].label)}
							</ToggleGroupItem>
						))}
					</ToggleGroup>
					{!previewable && settings.on && (
						<p className="text-muted-foreground text-xs" data-saturation-unheard="">{t("properties.dynamicsNoPreview", { name })}</p>
					)}
					<div className="flex items-stretch gap-2">
						<div
							role="img"
							aria-label={t("properties.saturationCurve")}
							className="bg-muted/40 relative aspect-square max-w-56 min-w-0 flex-1 overflow-hidden rounded-md border"
							data-saturation-curve=""
						>
							<svg className="absolute inset-0 size-full" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden>
								{/* Full level, in and out. */}
								{[fullLevel, 100 - fullLevel].map((at) => (
									<g key={at}>
										<line x1={at} x2={at} y1={0} y2={100} className="stroke-border" strokeWidth={1} vectorEffect="non-scaling-stroke" />
										<line x1={0} x2={100} y1={at} y2={at} className="stroke-border" strokeWidth={1} vectorEffect="non-scaling-stroke" />
									</g>
								))}
								{/* 1:1, the sound left as it is. */}
								<line x1={0} y1={100} x2={100} y2={0} className="stroke-muted-foreground/50" strokeWidth={1} strokeDasharray="3 3" vectorEffect="non-scaling-stroke" />
								<path d={curve} fill="none" className="stroke-primary" strokeWidth={2} vectorEffect="non-scaling-stroke" data-saturation-path="" />
							</svg>
						</div>
						<SaturationMeters elementId={element.id} active={settings.on} />
					</div>
					<div className="grid grid-cols-2 gap-2">
						{SAT_FIELDS.map((field) => {
							const param = satParamDefinition(satFieldKey(field));
							if (!param) return null;
							return (
								<div key={field}>
									<PropertyParamField
										param={param}
										value={settings[field]}
										suffix={SUFFIXES[field] || undefined}
										// A change turns it on, so what moves is heard.
										onPreview={(value) => preview(writeSaturation({ on: true, [field]: Number(value) }))}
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

/** The level going in and coming out, as bars and the out level in numbers, while the clip plays. */
function SaturationMeters({ elementId, active }: { elementId: string; active: boolean }) {
	const { t } = useI18n();
	const editor = useEditor();
	const rootRef = useRef<HTMLDivElement>(null);
	const inputRef = useRef<HTMLDivElement>(null);
	const outputRef = useRef<HTMLDivElement>(null);
	const textRef = useRef<HTMLSpanElement>(null);
	const live = useLive(rootRef);

	useEffect(() => {
		const input = inputRef.current;
		const output = outputRef.current;
		const text = textRef.current;
		if (!input || !output || !text || !live || !active) return;
		let frame = 0;
		let last = performance.now();
		let shownIn = GRAPH_MIN_DB;
		let shownOut = GRAPH_MIN_DB;
		const draw = (now: number) => {
			frame = requestAnimationFrame(draw);
			const ms = now - last;
			last = now;
			const reading = editor.audio.clipSaturationReading(elementId);
			shownIn = meterFall({ shown: shownIn, reading: reading?.input ?? GRAPH_MIN_DB, ms });
			shownOut = meterFall({ shown: shownOut, reading: reading?.output ?? GRAPH_MIN_DB, ms });
			input.style.height = `${Math.min(levelToX(shownIn), 1) * 100}%`;
			output.style.height = `${Math.min(levelToX(shownOut), 1) * 100}%`;
			text.textContent = shownOut > GRAPH_MIN_DB ? formatDb(shownOut) : "−∞";
		};
		frame = requestAnimationFrame(draw);
		return () => {
			cancelAnimationFrame(frame);
			input.style.height = "0%";
			output.style.height = "0%";
			text.textContent = "−∞";
		};
	}, [editor, elementId, live, active]);

	return (
		<div ref={rootRef} className="flex shrink-0 flex-col items-center gap-1" data-saturation-meters="">
			<div className="flex min-h-0 flex-1 gap-1.5">
				{[
					{ ref: inputRef, label: t("properties.compressorInput"), hint: t("properties.saturationInputHint"), color: "bg-emerald-500" },
					{ ref: outputRef, label: t("properties.saturationOutput"), hint: t("properties.saturationOutputHint"), color: "bg-sky-500" },
				].map(({ ref, label, hint, color }) => (
					<div key={label} className="flex flex-col items-center gap-1" title={hint}>
						<div className="bg-muted relative w-2.5 flex-1 overflow-hidden rounded-sm">
							<div ref={ref} className={cn("absolute inset-x-0 bottom-0", color)} style={{ height: "0%" }} />
						</div>
						<span className="text-muted-foreground text-[10px] leading-none">{label}</span>
					</div>
				))}
			</div>
			<span ref={textRef} className="text-muted-foreground w-12 text-center text-[10px] leading-none tabular-nums" aria-hidden>−∞</span>
		</div>
	);
}
