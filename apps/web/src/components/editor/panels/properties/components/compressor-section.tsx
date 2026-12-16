"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent, type ReactNode, type RefObject } from "react";
import { Section, SectionContent, SectionFields, SectionHeader, SectionTitle } from "@/components/section";
import { Switch } from "@/components/ui/switch";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { useEditor } from "@/editor/use-editor";
import { useCommittedRef } from "@/hooks/use-committed-ref";
import { useI18n } from "@/i18n/provider";
import type { StaticMessageKey } from "@/i18n/translate";
import {
	COMP_FIELDS,
	COMP_PRESET_SETTINGS,
	COMP_PRESETS,
	COMP_RATIO_MAX,
	COMP_STYLES,
	PUNCHY_ATTACK,
	PUNCHY_RATIOS,
	PUNCHY_RELEASE,
	punchyRatio,
	styledCompressor,
	compFieldKey,
	compParamDefinition,
	compressorCurveDb,
	compressorIsActive,
	compressorMakeupDb,
	readCompressor,
	writeCompressor,
	type CompressorField,
	type CompressorPreset,
	type CompressorSettings,
	type CompressorStyle,
} from "@/media/audio-compressor";
import type { ParamDefinition, ParamValue } from "@/params";
import type { PreviewGesture } from "@/core/managers/timeline-manager";
import type { SceneTracks, TimelineElement } from "@/timeline";
import { cn } from "@/utils/ui";
import { PropertyParamField } from "./property-param-field";
import { formatDb, wheelNotches } from "./equalizer-view";
import {
	GRAPH_MIN_DB,
	REDUCTION_METER_DB,
	dragRatio,
	dragThreshold,
	formatRatio,
	levelToX,
	levelToY,
	matchingCompPreset,
	meterFall,
	nudgeCompressor,
	ratioDotDb,
	resetDot,
	stepRatio,
	transferCurve,
	wheelKnee,
} from "./compressor-view";

type Dot = "threshold" | "ratio";

const PRESET_LABELS: Record<CompressorPreset, StaticMessageKey> = {
	gentleVoice: "properties.compPresetGentleVoice",
	podcastVoice: "properties.compPresetPodcastVoice",
	strongVoice: "properties.compPresetStrongVoice",
	musicGlue: "properties.compPresetMusicGlue",
	punch: "properties.compPresetPunch",
	limitPeaks: "properties.compPresetLimitPeaks",
	voiceOverLeveler: "properties.compPresetVoiceOverLeveler",
	tameShouts: "properties.compPresetTameShouts",
	catchShouts: "properties.compPresetCatchShouts",
	evenVoiceOver: "properties.compPresetEvenVoiceOver",
};
const STYLE_LABELS: Record<CompressorStyle, { label: StaticMessageKey; hint: StaticMessageKey }> = {
	clean: { label: "properties.compStyleClean", hint: "properties.compStyleCleanHint" },
	punchy: { label: "properties.compStylePunchy", hint: "properties.compStylePunchyHint" },
	smooth: { label: "properties.compStyleSmooth", hint: "properties.compStyleSmoothHint" },
};
/** The fields each style shows: Punchy has its ratios as buttons and no knee; Smooth only how far down and the gain. */
const STYLE_FIELDS: Record<CompressorStyle, readonly CompressorField[]> = {
	clean: COMP_FIELDS,
	punchy: ["threshold", "attack", "release", "makeup"],
	smooth: ["makeup"],
};
/** Punchy's attack and release, over their own ranges. */
function punchyParam(field: CompressorField, param: ParamDefinition): ParamDefinition {
	if (param.type !== "number") return param;
	if (field === "attack") return { ...param, min: PUNCHY_ATTACK.min, max: PUNCHY_ATTACK.max, scrubPerPixel: 0.005, slider: { min: PUNCHY_ATTACK.min, max: PUNCHY_ATTACK.max, curve: "log" } };
	if (field === "release") return { ...param, min: PUNCHY_RELEASE.min, max: PUNCHY_RELEASE.max, slider: { min: PUNCHY_RELEASE.min, max: PUNCHY_RELEASE.max, curve: "log" } };
	return param;
}
/** Smooth's one level control: how far under 0 dBFS it starts (the threshold, counted down). */
const PEAK_REDUCTION: ParamDefinition = {
	key: "compPeakReduction", labelKey: "params.compPeakReduction", type: "number", default: 18,
	min: 0, max: 60, step: 0.1, keyframable: false, scrubPerPixel: 0.1, slider: {},
};
/** Set side by side; the rest take a whole row each. Punchy's threshold has no ratio field beside it. */
const PAIRED_FIELDS: Record<CompressorStyle, ReadonlySet<CompressorField>> = {
	clean: new Set(["threshold", "ratio", "attack", "release"]),
	punchy: new Set(["attack", "release"]),
	smooth: new Set(),
};

const SUFFIXES: Record<CompressorField, string | undefined> = {
	threshold: "dB", ratio: ":1", attack: "ms", release: "ms", knee: "dB", makeup: "dB",
};

const CURVE_POINTS = 120;
const GRID_DB = [-48, -36, -24, -12];
const LABEL_DB: [number, string][] = [[-48, "−48"], [-24, "−24"]];
/** A wheel change is one Undo step once the wheel rests this long. */
const WHEEL_COMMIT_MS = 400;

function findElement(tracks: SceneTracks | null, id: string): TimelineElement | null {
	if (!tracks) return null;
	for (const track of [...tracks.overlay, tracks.main, ...tracks.audio]) {
		const found = track.elements.find((element) => element.id === id);
		if (found) return found;
	}
	return null;
}

/** A share of the graph (0–1) as a CSS position that keeps a 24 px dot whole inside it. */
function inside(share: number): string {
	return `clamp(0.75rem, ${(share * 100).toFixed(2)}%, calc(100% - 0.75rem))`;
}

function pathOf(points: readonly [number, number][]): string {
	return points.map(([x, y], i) => `${i === 0 ? "M" : "L"}${(x * 100).toFixed(2)} ${(y * 100).toFixed(2)}`).join(" ");
}

/**
 * A clip's compressor, as sound editors show one: its curve (input level across, output up) with a dot
 * for where it starts (threshold) and one for how hard it squeezes (ratio), meters for the level going
 * in and how far it turns the sound down, presets to start from, and a switch to hear the clip without
 * it. Each change is heard at once while the clip plays. In a clip's effect chain, `controls` (its grip
 * and menu) sit before the switch and `open` unfolds it even if it was folded before (just added).
 */
export function CompressorSection({ element, trackId, controls, open }: {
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
	const settings = useMemo(() => readCompressor(params), [params]);

	const preview = useCallback((patch: Record<string, ParamValue>) => {
		editor.timeline.previewElements({ updates: [{ trackId, elementId: element.id, updates: { params: patch } as Partial<TimelineElement> }] });
	}, [editor, trackId, element.id]);
	const commit = useCallback(() => editor.timeline.commitPreview(), [editor]);
	const apply = useCallback((patch: Record<string, ParamValue>) => {
		preview(patch);
		commit();
	}, [preview, commit]);

	const preset = settings.on ? matchingCompPreset(settings) : null;
	const sectionKey = `${element.id}:audio:compressor`;
	// Checked once: whether this page can run it in preview at all.
	const [previewable] = useState(() => editor.audio.canPreviewCompressor());

	return (
		<Section sectionKey={sectionKey} collapsible defaultOpen={compressorIsActive(settings)} forceOpen={open} className="border-t">
			<SectionHeader
				trailing={
					<>
						{controls}
						<Switch
							checked={settings.on}
							aria-label={t("properties.compressorOn")}
							title={t("properties.compressorOnHint")}
							onCheckedChange={(checked) => apply(writeCompressor({ on: checked }))}
						/>
					</>
				}
			>
				<SectionTitle>{t("properties.compressor")}</SectionTitle>
			</SectionHeader>
			<SectionContent>
				<SectionFields>
					<Select value={preset ?? ""} onValueChange={(next) => apply(writeCompressor({ on: true, ...COMP_PRESET_SETTINGS[next as CompressorPreset] }))}>
						<SelectTrigger className="w-full" aria-label={t("properties.compressorPreset")}>
							<SelectValue placeholder={t("properties.compressorCustom")} />
						</SelectTrigger>
						<SelectContent>
							{COMP_PRESETS.map((option) => (
								<SelectItem key={option} value={option}>{t(PRESET_LABELS[option])}</SelectItem>
							))}
						</SelectContent>
					</Select>
					<ToggleGroup
						type="single"
						variant="outline"
						size="sm"
						className="w-full"
						aria-label={t("params.compStyle")}
						value={settings.style}
						onValueChange={(next) => {
							const style = COMP_STYLES.find((option) => option === next);
							if (!style || style === settings.style) return;
							// Punchy stores the ratio and times it runs, so the fields show what is heard.
							const styled = styledCompressor({ ...settings, style });
							apply(writeCompressor({ on: true, style, ...(style === "punchy" && { ratio: styled.ratio, attack: styled.attack, release: styled.release }) }));
						}}
					>
						{COMP_STYLES.map((style) => (
							<ToggleGroupItem key={style} value={style} className="flex-1" title={t(STYLE_LABELS[style].hint)} data-comp-style={style}>
								{t(STYLE_LABELS[style].label)}
							</ToggleGroupItem>
						))}
					</ToggleGroup>
					{!previewable && settings.on && (
						<p className="text-muted-foreground text-xs" data-compressor-unheard="">{t("properties.compressorNoPreview")}</p>
					)}
					<CompressorGraph
						elementId={element.id}
						settings={settings}
						onlyThreshold={settings.style !== "clean"}
						onPreview={(change) => preview(writeCompressor(change))}
						onCommit={commit}
						onApply={(change) => apply(writeCompressor(change))}
					/>
					{settings.style === "punchy" && (
						<div className="flex flex-col gap-1">
							<span className="text-muted-foreground text-xs">{t("params.compRatio")}</span>
							<ToggleGroup
								type="single"
								variant="outline"
								size="sm"
								className="w-full"
								aria-label={t("params.compRatio")}
								value={settings.all ? "all" : String(punchyRatio(settings.ratio))}
								onValueChange={(next) => {
									if (!next) return;
									apply(writeCompressor(next === "all" ? { on: true, all: true } : { on: true, all: false, ratio: Number(next) }));
								}}
							>
								{PUNCHY_RATIOS.map((ratio) => (
									<ToggleGroupItem key={ratio} value={String(ratio)} className="flex-1">{ratio}</ToggleGroupItem>
								))}
								<ToggleGroupItem value="all" className="flex-1" title={t("properties.compRatioAllHint")}>{t("properties.compRatioAll")}</ToggleGroupItem>
							</ToggleGroup>
						</div>
					)}
					<div className="grid grid-cols-2 gap-2">
						{settings.style === "smooth" && (
							<div className="col-span-2">
								<PropertyParamField
									param={PEAK_REDUCTION}
									value={Math.round(-settings.threshold * 10) / 10}
									suffix="dB"
									onPreview={(value) => preview(writeCompressor({ on: true, threshold: -Number(value) }))}
									onCommit={commit}
								/>
							</div>
						)}
						{STYLE_FIELDS[settings.style].map((field) => {
							const found = compParamDefinition(compFieldKey(field));
							if (!found) return null;
							const param = settings.style === "punchy" ? punchyParam(field, found) : found;
							const makeup = field === "makeup";
							return (
								<div key={field} className={cn(!PAIRED_FIELDS[settings.style].has(field) && "col-span-2")}>
									<PropertyParamField
										param={param}
										// With auto make-up the field shows the gain it chose; changing it takes over by hand.
										value={makeup && settings.autoMakeup ? Math.round(compressorMakeupDb(settings) * 10) / 10 : settings[field]}
										suffix={SUFFIXES[field]}
										afterLabel={makeup ? (
											<>
												<span className="text-muted-foreground text-xs">{t("properties.compressorAuto")}</span>
												<Switch
													aria-label={t("params.compAutoMakeup")}
													title={t("properties.compressorAutoHint")}
													checked={settings.autoMakeup}
													// Turned off, it keeps the gain auto chose, so the level does not jump.
													onCheckedChange={(checked) => apply(writeCompressor({ on: true, autoMakeup: checked, ...(!checked && { makeup: compressorMakeupDb(settings) }) }))}
												/>
											</>
										) : undefined}
										onPreview={(value) => preview(writeCompressor({ on: true, [field]: Number(value), ...(makeup && { autoMakeup: false }) }))}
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

function CompressorGraph({ elementId, settings, onlyThreshold, onPreview, onCommit, onApply }: {
	elementId: string;
	settings: CompressorSettings;
	/** Punchy and Smooth set their own ratio and bend: only the threshold dot moves. */
	onlyThreshold: boolean;
	onPreview: (change: Partial<CompressorSettings>) => void;
	onCommit: () => void;
	onApply: (change: Partial<CompressorSettings>) => void;
}) {
	const { t } = useI18n();
	const { timeline } = useEditor();
	const graphRef = useRef<HTMLDivElement>(null);
	const drag = useRef<{ dot: Dot; pointerId: number; x: number; y: number; start: CompressorSettings; last: CompressorSettings; fine: boolean; moved: boolean; gesture: PreviewGesture } | null>(null);
	const [dragging, setDragging] = useState<Dot | null>(null);
	const wheelTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
	// The wheel turn in progress: notches added up from the setting when it began.
	const wheelTurn = useRef<{ dot: Dot; from: number; notches: number } | null>(null);

	// Off, the curve still shows what it would do, faded.
	const shown = useMemo(() => ({ ...settings, on: true }), [settings]);
	const curve = useMemo(() => pathOf(transferCurve(shown, CURVE_POINTS)), [shown]);
	const thresholdOut = compressorCurveDb(shown, shown.threshold);

	const flushWheel = useCallback(() => {
		wheelTurn.current = null;
		if (!wheelTimer.current) return;
		clearTimeout(wheelTimer.current);
		wheelTimer.current = null;
		onCommit();
	}, [onCommit]);
	const flushRef = useCommittedRef(flushWheel);
	useEffect(() => () => flushRef.current(), [flushRef]);

	// The wheel on the threshold dot softens or hardens the bend; on the ratio dot it steps the ratio.
	const wheel = useCommittedRef((dot: Dot, event: WheelEvent): boolean => {
		if (event.deltaY === 0 || onlyThreshold) return false;
		// Mid-drag the drag owns the change (and its one Undo step); the panel still does not scroll.
		if (drag.current) return true;
		if (wheelTurn.current?.dot !== dot) wheelTurn.current = { dot, from: dot === "threshold" ? settings.knee : settings.ratio, notches: 0 };
		const turn = wheelTurn.current;
		turn.notches += wheelNotches(event);
		// Up moves the ratio dot up, to a gentler ratio, a whole step at a time: a trackpad's small turns add up first.
		const steps = -Math.round(turn.notches);
		if (dot === "ratio" && steps === 0 && !wheelTimer.current) return true;
		onPreview(dot === "threshold" ? { on: true, knee: wheelKnee(turn.from, turn.notches) } : { on: true, ratio: stepRatio(turn.from, steps) });
		if (wheelTimer.current) clearTimeout(wheelTimer.current);
		wheelTimer.current = setTimeout(() => {
			wheelTimer.current = null;
			wheelTurn.current = null;
			onCommit();
		}, WHEEL_COMMIT_MS);
		return true;
	});
	useEffect(() => {
		const node = graphRef.current;
		if (!node) return;
		const onWheel = (event: WheelEvent) => {
			const dot = (event.target as Element | null)?.closest?.("[data-comp-dot]")?.getAttribute("data-comp-dot") as Dot | undefined;
			if (dot && wheel.current(dot, event)) event.preventDefault();
		};
		node.addEventListener("wheel", onWheel, { passive: false });
		return () => node.removeEventListener("wheel", onWheel);
	}, [wheel]);

	const onPointerDown = (dot: Dot) => (event: PointerEvent<HTMLDivElement>) => {
		if (event.button !== 0) return;
		flushWheel();
		event.preventDefault();
		event.currentTarget.focus({ preventScroll: true });
		event.currentTarget.setPointerCapture(event.pointerId);
		// Escape (or anything else that cancels a preview) puts the dot back where the drag began.
		const gesture = timeline.beginPreviewGesture(() => {
			drag.current = null;
			setDragging(null);
		});
		drag.current = { dot, pointerId: event.pointerId, x: event.clientX, y: event.clientY, start: settings, last: settings, fine: event.shiftKey, moved: false, gesture };
	};
	const onPointerMove = (event: PointerEvent<HTMLDivElement>) => {
		const current = drag.current;
		const graph = graphRef.current;
		if (!current || current.pointerId !== event.pointerId || !graph) return;
		// Shift pressed or let go mid-drag: carry on from here at the new speed, without a jump.
		if (event.shiftKey !== current.fine) Object.assign(current, { start: current.last, x: event.clientX, y: event.clientY, fine: event.shiftKey });
		const dx = event.clientX - current.x;
		const dy = event.clientY - current.y;
		if (!current.moved && Math.hypot(dx, dy) < 3) return;
		if (!current.moved) setDragging(current.dot);
		current.moved = true;
		const rect = graph.getBoundingClientRect();
		// Dragging a dot turns the compressor on, so what moves is heard.
		const next: Partial<CompressorSettings> = current.dot === "threshold"
			? { on: true, threshold: dragThreshold({ start: current.start.threshold, dx, width: rect.width, fine: current.fine }) }
			: { on: true, ratio: dragRatio({ start: current.start.ratio, dy, height: rect.height, fine: current.fine }) };
		current.last = { ...current.last, ...next };
		onPreview(next);
	};
	const endDrag = (event: PointerEvent<HTMLDivElement>, keep: boolean) => {
		const current = drag.current;
		if (!current || current.pointerId !== event.pointerId) return;
		drag.current = null;
		setDragging(null);
		if (!keep) {
			current.gesture.cancel();
			return;
		}
		current.gesture.finish();
		if (current.moved) onCommit();
	};
	// Delete and Backspace stay the editor's (they delete the clip): a double-click resets a dot.
	const onKeyDown = (dot: Dot) => (event: KeyboardEvent<HTMLDivElement>) => {
		if (event.defaultPrevented) return;
		const next = nudgeCompressor({ dot, settings, key: event.key, shift: event.shiftKey });
		if (!next) return;
		event.preventDefault();
		// A wheel turn still open is its own Undo step, and the next turn starts from here.
		flushWheel();
		onApply(next);
	};

	const dots: { dot: Dot; x: number; y: number; label: string; min: number; max: number; now: number; text: string }[] = [
		{ dot: "threshold", x: levelToX(shown.threshold), y: levelToY(thresholdOut), label: t("params.compThreshold"), min: GRAPH_MIN_DB, max: 0, now: shown.threshold, text: formatDb(shown.threshold) },
		...(onlyThreshold ? [] : [{ dot: "ratio" as const, x: 1, y: levelToY(ratioDotDb(shown)), label: t("params.compRatio"), min: 1, max: COMP_RATIO_MAX, now: shown.ratio, text: formatRatio(shown.ratio) }]),
	];

	return (
		<div className="flex items-stretch gap-2">
			<div
				ref={graphRef}
				role="group"
				aria-label={t("properties.compressorGraph")}
				title={t("properties.compressorHint")}
				className={cn("bg-muted/40 relative aspect-square max-w-56 min-w-0 flex-1 overflow-hidden rounded-md border select-none", !settings.on && "opacity-60")}
				data-compressor-graph=""
			>
				<svg className="absolute inset-0 size-full" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden>
					{GRID_DB.map((db) => (
						<g key={db}>
							<line x1={levelToX(db) * 100} x2={levelToX(db) * 100} y1={0} y2={100} className="stroke-border" strokeWidth={1} vectorEffect="non-scaling-stroke" />
							<line x1={0} x2={100} y1={levelToY(db) * 100} y2={levelToY(db) * 100} className="stroke-border" strokeWidth={1} vectorEffect="non-scaling-stroke" />
						</g>
					))}
					{/* 1:1, the sound left as it is. */}
					<line x1={0} y1={100} x2={100} y2={0} className="stroke-muted-foreground/50" strokeWidth={1} strokeDasharray="3 3" vectorEffect="non-scaling-stroke" />
					<line x1={levelToX(shown.threshold) * 100} x2={levelToX(shown.threshold) * 100} y1={0} y2={100} className="stroke-primary/40" strokeWidth={1} strokeDasharray="2 3" vectorEffect="non-scaling-stroke" />
					<path d={`${curve} L100 100 L0 100 Z`} className="fill-primary/10" />
					<path d={curve} fill="none" className="stroke-primary" strokeWidth={2} vectorEffect="non-scaling-stroke" />
				</svg>
				{LABEL_DB.map(([db, text]) => (
					<span key={db} className="text-muted-foreground pointer-events-none absolute bottom-0.5 -translate-x-1/2 text-[10px] leading-none" style={{ left: `${levelToX(db) * 100}%` }}>{text}</span>
				))}
				<LevelDot graphRef={graphRef} elementId={elementId} settings={shown} active={settings.on} />
				{dots.map(({ dot, x, y, label, min, max, now, text }) => (
					<div
						key={dot}
						role="slider"
						tabIndex={0}
						data-comp-dot={dot}
						data-control-keys="arrows"
						aria-label={label}
						aria-valuemin={min}
						aria-valuemax={max}
						aria-valuenow={now}
						aria-valuetext={text}
						className={cn(
							"focus-visible:ring-ring absolute z-10 flex size-6 -translate-x-1/2 -translate-y-1/2 touch-none items-center justify-center rounded-full outline-none focus-visible:ring-2",
							dot === "threshold" ? "cursor-ew-resize" : "cursor-ns-resize",
						)}
						// Kept whole inside the graph: the ratio dot sits on its right edge.
						style={{ left: inside(x), top: inside(y) }}
						onPointerDown={onPointerDown(dot)}
						onPointerMove={onPointerMove}
						onPointerUp={(event) => endDrag(event, true)}
						onPointerCancel={(event) => endDrag(event, false)}
						onLostPointerCapture={(event) => endDrag(event, true)}
						onDoubleClick={() => {
							flushWheel();
							onApply({ on: true, ...resetDot(dot) });
						}}
						onKeyDown={onKeyDown(dot)}
					>
						<span className="bg-primary border-background block size-3 rounded-full border-2 shadow-sm" />
					</div>
				))}
				{dragging && (
					<span className="bg-popover text-popover-foreground pointer-events-none absolute top-1 left-1/2 z-30 -translate-x-1/2 rounded px-1.5 py-0.5 text-[11px] whitespace-nowrap shadow">
						{dragging === "threshold" ? formatDb(settings.threshold) : formatRatio(settings.ratio)}
					</span>
				)}
			</div>
			<CompressorMeters elementId={elementId} active={settings.on} />
		</div>
	);
}

/** While the clip plays and the graph is in view: true. The meters run only then. */
export function useLive(ref: RefObject<Element | null>): boolean {
	const playing = useEditor((e) => e.playback.getIsPlaying());
	const [inView, setInView] = useState(false);
	useEffect(() => {
		const node = ref.current;
		if (!node || typeof IntersectionObserver === "undefined") return;
		// A folded section clips the graph to no height, which can still count as touching the view: ask for some of it.
		const observer = new IntersectionObserver(([entry]) => setInView((entry?.intersectionRatio ?? 0) >= 0.05), { threshold: [0, 0.05] });
		observer.observe(node);
		return () => observer.disconnect();
	}, [ref]);
	return playing && inView;
}

/** The level going in, as a dot riding the curve while the clip plays. */
function LevelDot({ graphRef, elementId, settings, active }: { graphRef: RefObject<HTMLDivElement | null>; elementId: string; settings: CompressorSettings; active: boolean }) {
	const editor = useEditor();
	const dotRef = useRef<HTMLSpanElement>(null);
	const live = useLive(graphRef);
	const settingsRef = useCommittedRef(settings);

	useEffect(() => {
		const dot = dotRef.current;
		if (!dot || !live || !active) return;
		let frame = 0;
		const draw = () => {
			frame = requestAnimationFrame(draw);
			const reading = editor.audio.clipCompressorReading(elementId);
			if (!reading || reading.level <= GRAPH_MIN_DB) {
				dot.style.opacity = "0";
				return;
			}
			dot.style.opacity = "1";
			dot.style.left = `${levelToX(reading.level) * 100}%`;
			dot.style.top = `${Math.min(Math.max(levelToY(compressorCurveDb(settingsRef.current, reading.level)), 0), 1) * 100}%`;
		};
		frame = requestAnimationFrame(draw);
		return () => {
			cancelAnimationFrame(frame);
			dot.style.opacity = "0";
		};
	}, [editor, elementId, live, active, settingsRef]);

	return <span ref={dotRef} aria-hidden className="bg-foreground pointer-events-none absolute z-0 size-2 -translate-x-1/2 -translate-y-1/2 rounded-full opacity-0" />;
}

/** Input level and gain reduction bars, with the reduction in numbers, while the clip plays. */
function CompressorMeters({ elementId, active }: { elementId: string; active: boolean }) {
	const { t } = useI18n();
	const editor = useEditor();
	const rootRef = useRef<HTMLDivElement>(null);
	const inputRef = useRef<HTMLDivElement>(null);
	const reductionRef = useRef<HTMLDivElement>(null);
	const textRef = useRef<HTMLSpanElement>(null);
	const live = useLive(rootRef);

	useEffect(() => {
		const input = inputRef.current;
		const reduction = reductionRef.current;
		const text = textRef.current;
		if (!input || !reduction || !text || !live || !active) return;
		let frame = 0;
		let last = performance.now();
		// Shown values, in dB: the input level and the reduction's depth (0 or more).
		let level = GRAPH_MIN_DB;
		let depth = 0;
		const draw = (now: number) => {
			frame = requestAnimationFrame(draw);
			const ms = now - last;
			last = now;
			const reading = editor.audio.clipCompressorReading(elementId);
			level = meterFall({ shown: level, reading: reading?.level ?? GRAPH_MIN_DB, ms });
			depth = meterFall({ shown: depth, reading: reading ? -reading.reduction : 0, ms });
			input.style.height = `${levelToX(level) * 100}%`;
			reduction.style.height = `${Math.min(depth / REDUCTION_METER_DB, 1) * 100}%`;
			text.textContent = depth >= 0.05 ? formatDb(-depth) : "0 dB";
		};
		frame = requestAnimationFrame(draw);
		return () => {
			cancelAnimationFrame(frame);
			input.style.height = "0%";
			reduction.style.height = "0%";
			text.textContent = "0 dB";
		};
	}, [editor, elementId, live, active]);

	return (
		<div ref={rootRef} className="flex shrink-0 flex-col items-center gap-1" data-compressor-meters="">
			<div className="flex min-h-0 flex-1 gap-1.5">
				<div className="flex flex-col items-center gap-1" title={t("properties.compressorInputHint")}>
					<div className="bg-muted relative w-2.5 flex-1 overflow-hidden rounded-sm">
						<div ref={inputRef} className="absolute inset-x-0 bottom-0 bg-emerald-500" style={{ height: "0%" }} />
					</div>
					<span className="text-muted-foreground text-[10px] leading-none">{t("properties.compressorInput")}</span>
				</div>
				<div className="flex flex-col items-center gap-1" title={t("properties.compressorReductionHint")}>
					<div className="bg-muted relative w-2.5 flex-1 overflow-hidden rounded-sm">
						{/* Reduction grows down from the top, as on a hardware compressor. */}
						<div ref={reductionRef} className="absolute inset-x-0 top-0 bg-amber-500" style={{ height: "0%" }} />
					</div>
					<span className="text-muted-foreground text-[10px] leading-none">{t("properties.compressorReduction")}</span>
				</div>
			</div>
			<span ref={textRef} className="text-muted-foreground w-12 text-center text-[10px] leading-none tabular-nums" aria-hidden>0 dB</span>
		</div>
	);
}
