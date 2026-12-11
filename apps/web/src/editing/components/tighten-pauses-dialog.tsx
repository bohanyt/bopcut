"use client";

import { useEffect, useMemo, useState } from "react";
import { audioTrackOf } from "@/media/audio-track";
import { create } from "zustand";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Slider } from "@/components/ui/slider";
import { Section, SectionContent } from "@/components/section";
import { TracksSnapshotCommand } from "@/commands/timeline/tracks-snapshot";
import type { EditorCore } from "@/core";
import { useEditor } from "@/editor/use-editor";
import { frameRateToFloat } from "@/fps/utils";
import { useI18n } from "@/i18n/provider";
import { buildWaveformSourceKey } from "@/media/waveform-summary";
import { waveformCache } from "@/services/waveform-cache/service";
import { agentIdsOf } from "@/timeline/range-cut";
import type { ElementRef } from "@/timeline/types";
import { generateUUID } from "@/utils/id";
import {
	applyTightenPauses,
	DEFAULT_PAUSE_OPTIONS,
	findAudioClip,
	planTightenPauses,
	type PauseCut,
	type PauseOptions,
	type PausePlan,
	type PauseTake,
} from "../tighten-pauses";

/** The audio takes whose pauses are being tightened, or null. */
export const useTightenPausesRequest = create<{ takes: ElementRef[] | null }>(() => ({ takes: null }));

/** The cuts the open Tighten pauses dialog would make, shaded on the takes in the timeline. */
export const useTightenPausesPreview = create<{ cuts: PauseCut[] }>(() => ({ cuts: [] }));

/** Tighten pauses for an audio clip, from its Audio properties tab, or for the audio clips selected. */
export function TightenPausesSection({ takes }: { takes: ElementRef[] }) {
	const { t } = useI18n();
	return (
		<Section sectionKey="tighten-pauses" className="border-t">
			<SectionContent className="pt-4">
				<Button variant="outline" size="sm" className="w-full" data-tighten-pauses onClick={() => useTightenPausesRequest.setState({ takes })}>
					{t("pauses.menu")}
				</Button>
			</SectionContent>
		</Section>
	);
}

/** Reads the waveform of each take: the same summary the timeline draws, so it is usually cached. */
async function readTakes(editor: EditorCore, takes: ElementRef[]): Promise<PauseTake[]> {
	const tracks = editor.scenes.getActiveScene().tracks;
	const assets = editor.media.getAssets();
	const read = await Promise.all(takes.map(async (take): Promise<PauseTake | null> => {
		const element = findAudioClip(tracks, take);
		if (!element) return null;
		const asset = element.sourceType === "upload" ? assets.find(({ id }) => id === element.mediaId) : undefined;
		const summary = await waveformCache.getSourceSummary(element.sourceType === "upload"
			? { sourceKey: buildWaveformSourceKey({ kind: "media", id: element.mediaId, track: audioTrackOf(asset) }), sourceFile: asset?.file,
				audioUrl: asset?.url, audioTrack: audioTrackOf(asset) }
			: { sourceKey: buildWaveformSourceKey({ kind: "library", id: element.sourceUrl }), audioBuffer: element.buffer, audioUrl: element.sourceUrl });
		// The take's words, when it has them: its filler sounds can go with the pauses.
		return { ...take, summary, ...(asset?.words?.length && { words: asset.words }) };
	}));
	return read.filter((take): take is PauseTake => take !== null);
}

/** Makes a plan's cuts on the open timeline as one Undo step; false when there is nothing to cut. */
export function applyPausePlan(editor: EditorCore, plan: PausePlan): boolean {
	if (!plan.cuts.length) return false;
	const before = editor.scenes.getActiveScene().tracks;
	const after = applyTightenPauses(before, plan, generateUUID, agentIdsOf(editor.scenes.getScenes().map((scene) => scene.tracks)));
	editor.command.execute({ command: new TracksSnapshotCommand({ before, after, ripples: false }) });
	return true;
}

/** Asks how much of each pause to keep, shows what it would cut, and tightens. Mounted once in the editor. */
export function TightenPausesHost() {
	const takes = useTightenPausesRequest((state) => state.takes);
	if (!takes?.length) return null;
	return <TightenPausesDialog key={takes.map(({ elementId }) => elementId).join(",")} takes={takes} onClose={() => useTightenPausesRequest.setState({ takes: null })} />;
}

const toNumber = (text: string) => (text.trim() === "" ? null : Number(text));
/** The slider's reach for the pause level; the field takes -90 to -5. */
const LEVEL_SLIDER = { min: -70, max: -10 };

/** A number with a slider beside its field: drag for a feel, type for an exact value. */
function SliderField({ id, label, min, max, step, value, shown, placeholder, onChange }: {
	id: string; label: string; min: number; max: number; step: number;
	/** The field's text; empty for an automatic value. */
	value: string;
	/** Where the thumb sits: the number, or the automatic value when the field is empty. */
	shown: number;
	placeholder?: string;
	onChange: (text: string) => void;
}) {
	const decimals = step < 0.1 ? 2 : step < 1 ? 1 : 0;
	return (
		<div className="flex flex-col gap-1.5">
			<Label htmlFor={id}>{label}</Label>
			<div className="flex items-center gap-3">
				<Slider
					aria-label={label}
					min={min}
					max={max}
					step={step}
					value={[Math.max(min, Math.min(max, Number.isFinite(shown) ? shown : min))]}
					onValueChange={([next]) => onChange(next.toFixed(decimals))}
				/>
				<Input id={id} className="w-20 shrink-0" type="number" inputMode="decimal" step={step} placeholder={placeholder} value={value} onChange={(event) => onChange(event.target.value)} />
			</div>
		</div>
	);
}

function TightenPausesDialog({ takes, onClose }: { takes: ElementRef[]; onClose: () => void }) {
	const { t } = useI18n();
	const editor = useEditor();
	const [read, setRead] = useState<PauseTake[] | null>(null);
	const [failed, setFailed] = useState(false);
	const [minPause, setMinPause] = useState(String(DEFAULT_PAUSE_OPTIONS.minPause));
	const [keep, setKeep] = useState(String(DEFAULT_PAUSE_OPTIONS.keep));
	const [level, setLevel] = useState("");
	const [fillers, setFillers] = useState(DEFAULT_PAUSE_OPTIONS.fillers ?? true);
	const hasWords = !!read?.some((take) => take.words?.length);

	useEffect(() => {
		let cancelled = false;
		readTakes(editor, takes).then((result) => { if (!cancelled) setRead(result); }, () => { if (!cancelled) setFailed(true); });
		return () => { cancelled = true; };
	}, [editor, takes]);

	const options = useMemo((): PauseOptions | null => {
		const values = { minPause: toNumber(minPause), keep: toNumber(keep), silence: toNumber(level) };
		if (values.minPause === null || !(values.minPause >= 0.1 && values.minPause <= 5)) return null;
		if (values.keep === null || !(values.keep >= 0 && values.keep <= 1) || values.keep * 2 > values.minPause) return null;
		if (values.silence !== null && !(values.silence >= -90 && values.silence <= -5)) return null;
		return { minPause: values.minPause, keep: values.keep, silence: values.silence, fillers };
	}, [minPause, keep, level, fillers]);

	const plan = useMemo(() => {
		if (!read || !options) return null;
		const project = editor.project.getActiveOrNull();
		if (!project) return null;
		return planTightenPauses({ tracks: editor.scenes.getActiveScene().tracks, takes: read, fps: frameRateToFloat(project.settings.fps), options });
	}, [editor, read, options]);

	// The cuts show on the takes behind the dialog while it is open.
	useEffect(() => {
		useTightenPausesPreview.setState({ cuts: plan?.cuts ?? [] });
	}, [plan]);
	useEffect(() => () => useTightenPausesPreview.setState({ cuts: [] }), []);
	const autoLevel = plan ? Object.values(plan.levels)[0] : undefined;

	const nameOf = (elementId: string) => {
		const element = editor.timeline.getElementsWithTracks({ elements: takes.filter((take) => take.elementId === elementId) })[0]?.element;
		return element?.name ?? elementId;
	};
	const skippedNames = (reason: PausePlan["skipped"][number]["reason"]) =>
		plan?.skipped.filter((skip) => skip.reason === reason).map(({ elementId }) => nameOf(elementId)).join(", ") ?? "";
	const seconds = (value: number) => value.toLocaleString(undefined, { maximumFractionDigits: 1 });

	const apply = () => {
		if (!read || !options) return;
		const project = editor.project.getActiveOrNull();
		if (!project) return;
		// Planned again on the timeline as it is now, in case it changed while the dialog was open.
		const fresh = planTightenPauses({ tracks: editor.scenes.getActiveScene().tracks, takes: read, fps: frameRateToFloat(project.settings.fps), options });
		onClose();
		if (applyPausePlan(editor, fresh)) toast.success(t("pauses.done", { count: fresh.cuts.length, seconds: seconds(fresh.removed) }));
	};

	return (
		<Dialog open onOpenChange={(open) => { if (!open) onClose(); }}>
			{/* Clear and high on the screen: the timeline below shows what would be cut. */}
			<DialogContent className="top-[34%] sm:max-w-md" overlayClassName="bg-transparent backdrop-blur-none">
				<DialogHeader>
					<DialogTitle>{t("pauses.title")}</DialogTitle>
					<DialogDescription>{t("pauses.description")}</DialogDescription>
				</DialogHeader>
				{/* A form: Enter in a field tightens. */}
				<form
					className="contents"
					onSubmit={(event) => {
						event.preventDefault();
						apply();
					}}
				>
				<DialogBody className="gap-3">
						<SliderField id="pauses-min" label={t("pauses.minPause")} min={0.1} max={2} step={0.05} value={minPause} shown={Number(minPause)} onChange={setMinPause} />
						<SliderField id="pauses-keep" label={t("pauses.keep")} min={0} max={0.5} step={0.01} value={keep} shown={Number(keep)} onChange={setKeep} />
						<div className="flex flex-col gap-1.5">
							<SliderField
								id="pauses-level"
								label={t("pauses.level")}
								min={LEVEL_SLIDER.min}
								max={LEVEL_SLIDER.max}
								step={1}
								value={level}
								shown={level.trim() === "" ? (autoLevel ?? -40) : Number(level)}
								placeholder={t("pauses.levelAuto")}
								onChange={setLevel}
							/>
							{level.trim() !== "" && (
								<Button type="button" variant="link" size="sm" className="self-start text-xs" onClick={() => setLevel("")}>{t("pauses.levelUseAuto")}</Button>
							)}
						</div>
						{hasWords && (
							<div className="flex items-center gap-2">
								<Checkbox id="pauses-fillers" checked={fillers} onCheckedChange={(checked) => setFillers(checked === true)} />
								<Label htmlFor="pauses-fillers" className="text-sm font-normal">{t("pauses.fillers")}</Label>
							</div>
						)}
						<p className="text-muted-foreground text-xs">{t("pauses.previewHint")}</p>
						<p role="status" className="text-muted-foreground text-sm">
							{failed ? t("pauses.failed")
								: !read ? t("pauses.reading")
								: !options ? t("pauses.invalid")
								: plan && plan.cuts.length ? t("pauses.summary", { count: plan.cuts.length, seconds: seconds(plan.removed) })
								: t("pauses.none")}
						</p>
						{plan && skippedNames("locked") && <p className="text-muted-foreground text-xs">{t("pauses.skippedLocked", { names: skippedNames("locked") })}</p>}
						{plan && skippedNames("retimed") && <p className="text-muted-foreground text-xs">{t("pauses.skippedRetimed", { names: skippedNames("retimed") })}</p>}
						{plan && skippedNames("noSound") && <p className="text-muted-foreground text-xs">{t("pauses.skippedNoSound", { names: skippedNames("noSound") })}</p>}
				</DialogBody>
				<DialogFooter>
					<Button type="button" variant="outline" onClick={onClose}>{t("common.cancel")}</Button>
					<Button type="submit" disabled={!plan?.cuts.length}>{t("pauses.apply")}</Button>
				</DialogFooter>
				</form>
			</DialogContent>
		</Dialog>
	);
}
