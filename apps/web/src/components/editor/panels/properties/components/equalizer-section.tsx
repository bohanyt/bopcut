"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent, type ReactNode } from "react";
import { Section, SectionContent, SectionFields, SectionHeader, SectionTitle } from "@/components/section";
import { Switch } from "@/components/ui/switch";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useEditor } from "@/editor/use-editor";
import { useCommittedRef } from "@/hooks/use-committed-ref";
import { useI18n } from "@/i18n/provider";
import type { StaticMessageKey } from "@/i18n/translate";
import {
	EQ_BAND_SPECS,
	EQ_BANDS,
	EQ_HZ_MAX,
	EQ_HZ_MIN,
	EQ_PRESET_BANDS,
	EQ_PRESETS,
	eqCurveDb,
	eqIsActive,
	eqParamDefinition,
	readEq,
	writeEq,
	writeEqBand,
	type EqBand,
	type EqBandState,
	type EqPreset,
	type EqSettings,
	type EqSlope,
} from "@/media/audio-eq";
import type { ParamValue } from "@/params";
import type { PreviewGesture } from "@/core/managers/timeline-manager";
import type { SceneTracks, TimelineElement } from "@/timeline";
import { cn } from "@/utils/ui";
import { PropertyParamField } from "./property-param-field";
import {
	bandOnly,
	dbToY,
	dragBand,
	formatDb,
	formatHz,
	hzToX,
	matchingPreset,
	nudgeBand,
	resetBand,
	spectrumPath,
	stepSlope,
	wheelNotches,
	wheelQ,
	xToHz,
} from "./equalizer-view";

/** Low to high like a rainbow, so a band's colour says where it sits. */
const BAND_COLORS: Record<EqBand, string> = {
	lowCut: "#ef4444",
	low: "#f97316",
	mid1: "#eab308",
	mid2: "#22c55e",
	mid3: "#06b6d4",
	high: "#3b82f6",
	highCut: "#a855f7",
};

const SLOPE_LABELS: Record<EqSlope, StaticMessageKey> = { 12: "params.eqSlope12", 24: "params.eqSlope24", 48: "params.eqSlope48" };

const PRESET_LABELS: Record<EqPreset, StaticMessageKey> = {
	flat: "properties.eqPresetFlat",
	clearVoice: "properties.eqPresetClearVoice",
	podcastVoice: "properties.eqPresetPodcastVoice",
	deMud: "properties.eqPresetDeMud",
	warm: "properties.eqPresetWarm",
	speechRolloff: "properties.eqPresetSpeechRolloff",
	rumble100: "properties.eqPresetRumble100",
	bassBoost: "properties.eqPresetBassBoost",
	bassCut: "properties.eqPresetBassCut",
	trebleBoost: "properties.eqPresetTrebleBoost",
	trebleCut: "properties.eqPresetTrebleCut",
	telephone: "properties.eqPresetTelephone",
	amRadio: "properties.eqPresetAmRadio",
};

/** The graph's drawing box: 1000 wide, GRAPH_HEIGHT high, stretched to the panel. */
const GRAPH_HEIGHT = 400;
const CURVE_POINTS = 240;
const CURVE_HZ = Array.from({ length: CURVE_POINTS + 1 }, (_, i) => xToHz(i / CURVE_POINTS));
const GRID_HZ = [50, 100, 200, 500, 1000, 2000, 5000, 10_000];
const LABEL_HZ: [number, string][] = [[100, "100"], [1000, "1k"], [10_000, "10k"]];
const GRID_DB = [-18, -12, -6, 6, 12, 18];
const LABEL_DB: [number, string][] = [[12, "+12"], [0, "0"], [-12, "−12"]];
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

function curvePath(db: readonly number[]): string {
	return db.map((value, i) => `${i === 0 ? "M" : "L"}${((i / CURVE_POINTS) * 1000).toFixed(1)} ${(dbToY(value) * GRAPH_HEIGHT).toFixed(1)}`).join(" ");
}

/** The area between a curve and the 0 dB line. */
function areaPath(db: readonly number[]): string {
	const zero = (dbToY(0) * GRAPH_HEIGHT).toFixed(1);
	return `${curvePath(db)} L1000 ${zero} L0 ${zero} Z`;
}

/**
 * A clip's equalizer, as sound editors show one: a curve over the clip's live spectrum with a dot
 * per band to drag, presets to start from, and a switch to hear the clip without it. Each change is
 * heard at once while the clip plays. In a clip's effect chain, `controls` (its grip and menu) sit
 * before the switch and `open` unfolds it even if it was folded before (just added).
 */
export function EqualizerSection({ element, trackId, controls, open }: {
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
	const settings = useMemo(() => readEq(params), [params]);
	const [selected, setSelected] = useState<EqBand>(() => EQ_BANDS.find((band) => settings.bands[band].on) ?? "mid2");

	const preview = useCallback((patch: Record<string, ParamValue>) => {
		editor.timeline.previewElements({ updates: [{ trackId, elementId: element.id, updates: { params: patch } as Partial<TimelineElement> }] });
	}, [editor, trackId, element.id]);
	const commit = useCallback(() => editor.timeline.commitPreview(), [editor]);
	const apply = useCallback((patch: Record<string, ParamValue>) => {
		preview(patch);
		commit();
	}, [preview, commit]);

	const preset = matchingPreset(settings);
	const enabled = !settings.bypass;
	const sectionKey = `${element.id}:audio:equalizer`;
	const label = t("properties.equalizer");

	return (
		<Section sectionKey={sectionKey} collapsible defaultOpen={eqIsActive({ ...settings, bypass: false })} forceOpen={open} className="border-t">
			<SectionHeader
				trailing={
					<>
						{controls}
						<Switch
							checked={enabled}
							aria-label={t("properties.equalizerOn")}
							title={t("properties.equalizerOnHint")}
							onCheckedChange={(checked) => apply({ eqBypass: !checked })}
						/>
					</>
				}
			>
				<SectionTitle>{label}</SectionTitle>
			</SectionHeader>
			<SectionContent>
				<SectionFields>
					<Select value={preset ?? ""} onValueChange={(next) => apply(writeEq({ bypass: settings.bypass, bands: EQ_PRESET_BANDS[next as EqPreset] }))}>
						<SelectTrigger className="w-full" aria-label={t("properties.equalizerPreset")}>
							<SelectValue placeholder={t("properties.equalizerCustom")} />
						</SelectTrigger>
						<SelectContent>
							{EQ_PRESETS.map((option) => (
								<SelectItem key={option} value={option}>{t(PRESET_LABELS[option])}</SelectItem>
							))}
						</SelectContent>
					</Select>
					<EqualizerGraph
						elementId={element.id}
						settings={settings}
						selected={selected}
						onSelect={setSelected}
						onPreview={(band, state) => preview(writeEqBand(band, state))}
						onCommit={commit}
						onApply={(band, state) => apply(writeEqBand(band, state))}
					/>
					<BandPicker settings={settings} selected={selected} onSelect={setSelected} />
					<BandFields
						band={selected}
						state={settings.bands[selected]}
						onPreview={(state) => preview(writeEqBand(selected, state))}
						onCommit={commit}
					/>
				</SectionFields>
			</SectionContent>
		</Section>
	);
}

function EqualizerGraph({ elementId, settings, selected, onSelect, onPreview, onCommit, onApply }: {
	elementId: string;
	settings: EqSettings;
	selected: EqBand;
	onSelect: (band: EqBand) => void;
	onPreview: (band: EqBand, state: Partial<EqBandState>) => void;
	onCommit: () => void;
	onApply: (band: EqBand, state: Partial<EqBandState>) => void;
}) {
	const { t } = useI18n();
	const { timeline } = useEditor();
	const graphRef = useRef<HTMLDivElement>(null);
	const drag = useRef<{
		band: EqBand; pointerId: number; x: number; y: number; start: EqBandState; last: EqBandState; fine: boolean; moved: boolean;
		gesture: PreviewGesture;
	} | null>(null);
	const [dragging, setDragging] = useState<EqBand | null>(null);
	const wheelTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
	// The wheel turn in progress: notches added up from the band's width and slope when it began.
	const wheelTurn = useRef<{ band: EqBand; q: number; slope: EqSlope; notches: number } | null>(null);

	const curve = useMemo(() => eqCurveDb(settings, CURVE_HZ), [settings]);
	const own = useMemo(() => eqCurveDb(bandOnly(settings, selected), CURVE_HZ), [settings, selected]);
	const muted = settings.bypass;

	const flushWheel = useCallback(() => {
		wheelTurn.current = null;
		if (!wheelTimer.current) return;
		clearTimeout(wheelTimer.current);
		wheelTimer.current = null;
		onCommit();
	}, [onCommit]);
	const flushRef = useCommittedRef(flushWheel);
	useEffect(() => () => flushRef.current(), [flushRef]);

	// The wheel on a mid dot that is on changes its width, on a cut that is on its slope; elsewhere the panel scrolls.
	const wheel = useCommittedRef((band: EqBand, event: WheelEvent): boolean => {
		const state = settings.bands[band];
		const kind = EQ_BAND_SPECS[band].kind;
		if (kind === "shelf" || !state.on || event.deltaY === 0) return false;
		if (wheelTurn.current?.band !== band) wheelTurn.current = { band, q: state.q, slope: state.slope, notches: 0 };
		const turn = wheelTurn.current;
		turn.notches += wheelNotches(event);
		onPreview(band, kind === "bell" ? { q: wheelQ(turn.q, turn.notches) } : { slope: stepSlope(turn.slope, turn.notches) });
		onSelect(band);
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
			const dot = (event.target as Element | null)?.closest?.("[data-eq-band]");
			const band = dot?.getAttribute("data-eq-band") as EqBand | undefined;
			if (band && wheel.current(band, event)) event.preventDefault();
		};
		node.addEventListener("wheel", onWheel, { passive: false });
		return () => node.removeEventListener("wheel", onWheel);
	}, [wheel]);

	const onPointerDown = (band: EqBand) => (event: PointerEvent<HTMLDivElement>) => {
		if (event.button !== 0) return;
		flushWheel();
		event.preventDefault();
		event.currentTarget.focus({ preventScroll: true });
		event.currentTarget.setPointerCapture(event.pointerId);
		onSelect(band);
		const state = settings.bands[band];
		// Escape (or anything else that cancels a preview) puts the band back where the drag began.
		const gesture = timeline.beginPreviewGesture(() => {
			drag.current = null;
			setDragging(null);
		});
		drag.current = { band, pointerId: event.pointerId, x: event.clientX, y: event.clientY, start: state, last: state, fine: event.shiftKey, moved: false, gesture };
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
		if (!current.moved) setDragging(current.band);
		current.moved = true;
		const rect = graph.getBoundingClientRect();
		const next = dragBand({ band: current.band, start: current.start, dx, dy, width: rect.width, height: rect.height, fine: current.fine });
		current.last = { ...current.last, ...next };
		onPreview(current.band, next);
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
	// Delete and Backspace stay the editor's (they delete the clip): a double-click resets a band.
	const onKeyDown = (band: EqBand) => (event: KeyboardEvent<HTMLDivElement>) => {
		if (event.defaultPrevented) return;
		const state = settings.bands[band];
		const next = nudgeBand({ band, state, key: event.key, shift: event.shiftKey });
		if (!next) return;
		event.preventDefault();
		onApply(band, next);
	};

	const shownHz = (band: EqBand) => settings.bands[band].hz;
	const dotY = (band: EqBand) => {
		const state = settings.bands[band];
		const kind = EQ_BAND_SPECS[band].kind;
		if (kind === "cut") return state.on ? dbToY(curve[Math.round(hzToX(state.hz) * CURVE_POINTS)] ?? 0) : dbToY(0);
		return dbToY(state.db);
	};
	const describe = (band: EqBand) => {
		const state = settings.bands[band];
		const name = t(EQ_BAND_SPECS[band].labelKey);
		if (!state.on) return t("properties.equalizerBandOff", { band: name });
		const kind = EQ_BAND_SPECS[band].kind;
		return t("properties.equalizerBand", { band: name, frequency: formatHz(state.hz), gain: kind === "cut" ? t(SLOPE_LABELS[state.slope]) : formatDb(state.db) });
	};

	return (
		<div className="flex flex-col gap-1.5">
			<div
				ref={graphRef}
				role="group"
				aria-label={t("properties.equalizerGraph")}
				title={t("properties.equalizerHint")}
				className={cn("bg-muted/40 relative h-36 w-full overflow-hidden rounded-md border select-none", muted && "opacity-60")}
				data-equalizer-graph=""
			>
				<svg className="absolute inset-0 size-full" viewBox={`0 0 1000 ${GRAPH_HEIGHT}`} preserveAspectRatio="none" aria-hidden>
					{GRID_HZ.map((hz) => (
						<line key={hz} x1={hzToX(hz) * 1000} x2={hzToX(hz) * 1000} y1={0} y2={GRAPH_HEIGHT} className="stroke-border" strokeWidth={1} vectorEffect="non-scaling-stroke" />
					))}
					{GRID_DB.map((db) => (
						<line key={db} x1={0} x2={1000} y1={dbToY(db) * GRAPH_HEIGHT} y2={dbToY(db) * GRAPH_HEIGHT} className="stroke-border" strokeWidth={1} strokeDasharray="2 4" vectorEffect="non-scaling-stroke" />
					))}
					<line x1={0} x2={1000} y1={dbToY(0) * GRAPH_HEIGHT} y2={dbToY(0) * GRAPH_HEIGHT} className="stroke-muted-foreground/50" strokeWidth={1} vectorEffect="non-scaling-stroke" />
					<EqSpectrum elementId={elementId} />
					{settings.bands[selected].on && !muted && (
						<path d={areaPath(own)} fill={BAND_COLORS[selected]} fillOpacity={0.18} />
					)}
					<path d={areaPath(curve)} className="fill-primary/10" />
					<path d={curvePath(curve)} fill="none" className="stroke-primary" strokeWidth={2} vectorEffect="non-scaling-stroke" />
				</svg>
				{LABEL_HZ.map(([hz, text]) => (
					<span key={hz} className="text-muted-foreground pointer-events-none absolute bottom-0.5 -translate-x-1/2 text-[10px] leading-none" style={{ left: `${hzToX(hz) * 100}%` }}>{text}</span>
				))}
				{LABEL_DB.map(([db, text]) => (
					<span key={db} className="text-muted-foreground pointer-events-none absolute left-1 -translate-y-1/2 text-[10px] leading-none" style={{ top: `${dbToY(db) * 100}%` }}>{text}</span>
				))}
				{EQ_BANDS.map((band) => {
					const state = settings.bands[band];
					const isSelected = band === selected;
					return (
						<div
							key={band}
							role="slider"
							tabIndex={0}
							data-eq-band={band}
							data-control-keys="arrows"
							aria-label={t(EQ_BAND_SPECS[band].labelKey)}
							aria-valuemin={EQ_HZ_MIN}
							aria-valuemax={EQ_HZ_MAX}
							aria-valuenow={Math.round(state.hz)}
							aria-valuetext={describe(band)}
							className={cn(
								"focus-visible:ring-ring absolute flex size-6 -translate-x-1/2 -translate-y-1/2 cursor-grab touch-none items-center justify-center rounded-full outline-none focus-visible:ring-2 active:cursor-grabbing",
								isSelected ? "z-20" : "z-10",
							)}
							style={{ left: `${hzToX(shownHz(band)) * 100}%`, top: `${dotY(band) * 100}%` }}
							onPointerDown={onPointerDown(band)}
							onPointerMove={onPointerMove}
							onPointerUp={(event) => endDrag(event, true)}
							onPointerCancel={(event) => endDrag(event, false)}
							onLostPointerCapture={(event) => endDrag(event, true)}
							onDoubleClick={() => onApply(band, resetBand(band))}
							onKeyDown={onKeyDown(band)}
						>
							<span
								className={cn("block rounded-full border-2 shadow-sm transition-[width,height]", isSelected ? "size-3.5 ring-2 ring-foreground/70" : "size-3")}
								style={{ borderColor: BAND_COLORS[band], backgroundColor: state.on ? BAND_COLORS[band] : "var(--background)" }}
							/>
						</div>
					);
				})}
				{dragging && (
					<span
						className="bg-popover text-popover-foreground pointer-events-none absolute z-30 -translate-x-1/2 rounded px-1.5 py-0.5 text-[11px] whitespace-nowrap shadow"
						style={{ left: `${Math.min(85, Math.max(15, hzToX(shownHz(dragging)) * 100))}%`, top: 4 }}
					>
						{formatHz(settings.bands[dragging].hz)}
						{EQ_BAND_SPECS[dragging].kind !== "cut" && ` · ${formatDb(settings.bands[dragging].db)}`}
					</span>
				)}
			</div>
		</div>
	);
}

/** The clip's sound after the equalizer, drawn behind the curve while it plays and the graph is in view. */
function EqSpectrum({ elementId }: { elementId: string }) {
	const editor = useEditor();
	const playing = useEditor((e) => e.playback.getIsPlaying());
	const pathRef = useRef<SVGPathElement>(null);
	const [inView, setInView] = useState(false);

	useEffect(() => {
		const path = pathRef.current;
		const svg = path?.ownerSVGElement;
		if (!svg || typeof IntersectionObserver === "undefined") return;
		// A folded section clips the graph to no height, which can still count as touching the view: ask for some of it.
		const observer = new IntersectionObserver(([entry]) => setInView((entry?.intersectionRatio ?? 0) >= 0.05), { threshold: [0, 0.05] });
		observer.observe(svg);
		return () => observer.disconnect();
	}, []);

	useEffect(() => {
		const path = pathRef.current;
		if (!path || !playing || !inView) return;
		let frame = 0;
		let bins: Float32Array<ArrayBuffer> | null = null;
		const draw = () => {
			frame = requestAnimationFrame(draw);
			const analyser = editor.audio.clipAnalyser(elementId);
			if (!analyser) {
				path.setAttribute("d", "");
				return;
			}
			if (bins?.length !== analyser.frequencyBinCount) bins = new Float32Array(analyser.frequencyBinCount);
			analyser.getFloatFrequencyData(bins);
			path.setAttribute("d", spectrumPath({ bins, sampleRate: analyser.context.sampleRate, fftSize: analyser.fftSize, height: GRAPH_HEIGHT }));
		};
		frame = requestAnimationFrame(draw);
		return () => {
			cancelAnimationFrame(frame);
			path.setAttribute("d", "");
		};
	}, [editor, elementId, playing, inView]);

	return <path ref={pathRef} className="fill-muted-foreground/20" d="" />;
}

function BandPicker({ settings, selected, onSelect }: { settings: EqSettings; selected: EqBand; onSelect: (band: EqBand) => void }) {
	const { t } = useI18n();
	return (
		<div role="group" aria-label={t("properties.equalizerBands")} className="flex items-center justify-between gap-1">
			{EQ_BANDS.map((band) => {
				const name = t(EQ_BAND_SPECS[band].labelKey);
				const isSelected = band === selected;
				return (
					<button
						key={band}
						type="button"
						aria-pressed={isSelected}
						aria-label={name}
						title={name}
						className={cn(
							"hover:bg-accent focus-visible:ring-ring flex h-7 flex-1 items-center justify-center rounded-md outline-none focus-visible:ring-2",
							isSelected && "bg-accent",
						)}
						onClick={() => onSelect(band)}
					>
						<span
							className="block size-2.5 rounded-full border-2"
							style={{ borderColor: BAND_COLORS[band], backgroundColor: settings.bands[band].on ? BAND_COLORS[band] : "transparent" }}
						/>
					</button>
				);
			})}
		</div>
	);
}

function BandFields({ band, state, onPreview, onCommit }: {
	band: EqBand;
	state: EqBandState;
	onPreview: (state: Partial<EqBandState>) => void;
	onCommit: () => void;
}) {
	const { t } = useI18n();
	const { kind, keys, labelKey } = EQ_BAND_SPECS[band];
	const definition = (key: string | undefined) => (key ? eqParamDefinition(key) : null);
	const hz = definition(keys.hz);
	const db = definition(keys.db);
	const q = definition(keys.q);
	const slope = definition(keys.slope);
	const on = definition(keys.on);
	return (
		<div className="flex flex-col gap-3" data-equalizer-band={band}>
			<div className="flex min-h-5 items-center gap-2">
				<span className="block size-2.5 rounded-full" style={{ backgroundColor: BAND_COLORS[band] }} />
				<span className="text-xs font-medium">{t(labelKey)}</span>
				{on && (
					<Switch
						className="ml-auto"
						checked={state.on}
						aria-label={t("properties.equalizerBandOn", { band: t(labelKey) })}
						onCheckedChange={(checked) => {
							onPreview({ on: checked });
							onCommit();
						}}
					/>
				)}
			</div>
			{hz && <PropertyParamField key={`${band}:hz`} param={hz} value={Math.round(state.hz)} suffix="Hz" onPreview={(value) => onPreview({ hz: Number(value) })} onCommit={onCommit} />}
			{(db || q) && (
				<div className={cn("grid gap-2", db && q && "grid-cols-2")}>
					{db && <PropertyParamField key={`${band}:db`} param={db} value={state.db} suffix="dB" onPreview={(value) => onPreview({ db: Number(value) })} onCommit={onCommit} />}
					{q && <PropertyParamField key={`${band}:q`} param={q} value={state.q} onPreview={(value) => onPreview({ q: Number(value) })} onCommit={onCommit} />}
				</div>
			)}
			{slope && kind === "cut" && (
				<PropertyParamField key={`${band}:slope`} param={slope} value={String(state.slope)} onPreview={(value) => onPreview({ on: true, slope: Number(value) as EqSlope })} onCommit={onCommit} />
			)}
		</div>
	);
}
