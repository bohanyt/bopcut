"use client";

import { useEffect, useMemo, useState } from "react";
import { create } from "zustand";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { TracksSnapshotCommand } from "@/commands/timeline/tracks-snapshot";
import type { EditorCore } from "@/core";
import { useEditor } from "@/editor/use-editor";
import { frameRateToFloat } from "@/fps/utils";
import { useI18n } from "@/i18n/provider";
import { buildWaveformSourceKey } from "@/media/waveform-summary";
import { waveformCache } from "@/services/waveform-cache/service";
import type { ElementRef } from "@/timeline/types";
import { generateUUID } from "@/utils/id";
import {
	applyTightenPauses,
	DEFAULT_PAUSE_OPTIONS,
	findAudioClip,
	planTightenPauses,
	type PauseOptions,
	type PausePlan,
	type PauseTake,
} from "../tighten-pauses";

/** The audio takes whose pauses are being tightened, or null. */
export const useTightenPausesRequest = create<{ takes: ElementRef[] | null }>(() => ({ takes: null }));

/** Reads the waveform of each take: the same summary the timeline draws, so it is usually cached. */
async function readTakes(editor: EditorCore, takes: ElementRef[]): Promise<PauseTake[]> {
	const tracks = editor.scenes.getActiveScene().tracks;
	const assets = editor.media.getAssets();
	const read = await Promise.all(takes.map(async (take): Promise<PauseTake | null> => {
		const element = findAudioClip(tracks, take);
		if (!element) return null;
		const asset = element.sourceType === "upload" ? assets.find(({ id }) => id === element.mediaId) : undefined;
		const summary = await waveformCache.getSourceSummary(element.sourceType === "upload"
			? { sourceKey: buildWaveformSourceKey({ kind: "media", id: element.mediaId }), sourceFile: asset?.file, audioUrl: asset?.url }
			: { sourceKey: buildWaveformSourceKey({ kind: "library", id: element.sourceUrl }), audioBuffer: element.buffer, audioUrl: element.sourceUrl });
		return { ...take, summary };
	}));
	return read.filter((take): take is PauseTake => take !== null);
}

/** Makes a plan's cuts on the open timeline as one Undo step; false when there is nothing to cut. */
export function applyPausePlan(editor: EditorCore, plan: PausePlan): boolean {
	if (!plan.cuts.length) return false;
	const before = editor.scenes.getActiveScene().tracks;
	const after = applyTightenPauses(before, plan, generateUUID);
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

function TightenPausesDialog({ takes, onClose }: { takes: ElementRef[]; onClose: () => void }) {
	const { t } = useI18n();
	const editor = useEditor();
	const [read, setRead] = useState<PauseTake[] | null>(null);
	const [failed, setFailed] = useState(false);
	const [minPause, setMinPause] = useState(String(DEFAULT_PAUSE_OPTIONS.minPause));
	const [keep, setKeep] = useState(String(DEFAULT_PAUSE_OPTIONS.keep));
	const [level, setLevel] = useState("");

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
		return { minPause: values.minPause, keep: values.keep, silence: values.silence };
	}, [minPause, keep, level]);

	const plan = useMemo(() => {
		if (!read || !options) return null;
		const project = editor.project.getActiveOrNull();
		if (!project) return null;
		return planTightenPauses({ tracks: editor.scenes.getActiveScene().tracks, takes: read, fps: frameRateToFloat(project.settings.fps), options });
	}, [editor, read, options]);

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
			<DialogContent className="sm:max-w-md">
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
						<div className="grid grid-cols-[1fr_6rem] items-center gap-x-3 gap-y-2">
							<Label htmlFor="pauses-min">{t("pauses.minPause")}</Label>
							<Input id="pauses-min" type="number" inputMode="decimal" step="0.05" min="0.1" max="5" value={minPause} onChange={(event) => setMinPause(event.target.value)} />
							<Label htmlFor="pauses-keep">{t("pauses.keep")}</Label>
							<Input id="pauses-keep" type="number" inputMode="decimal" step="0.01" min="0" max="1" value={keep} onChange={(event) => setKeep(event.target.value)} />
							<Label htmlFor="pauses-level">{t("pauses.level")}</Label>
							<Input id="pauses-level" type="number" inputMode="decimal" step="1" min="-90" max="-5" placeholder={t("pauses.levelAuto")} value={level} onChange={(event) => setLevel(event.target.value)} />
						</div>
						<p role="status" className="text-muted-foreground text-sm">
							{failed ? t("pauses.failed")
								: !read ? t("pauses.reading")
								: !options ? t("pauses.invalid")
								: plan && plan.cuts.length ? t("pauses.summary", { count: plan.cuts.length, seconds: seconds(plan.removed) })
								: t("pauses.none")}
						</p>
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
