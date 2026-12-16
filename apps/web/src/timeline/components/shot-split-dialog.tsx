"use client";

import { useEffect, useMemo, useState } from "react";
import { create } from "zustand";
import { toast } from "sonner";
import { SliderField } from "@/components/slider-field";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Progress } from "@/components/ui/progress";
import { TracksSnapshotCommand } from "@/commands/timeline/tracks-snapshot";
import type { EditorCore } from "@/core";
import { useEditor } from "@/editor/use-editor";
import type { FrameRate } from "opencut-wasm";
import { useI18n } from "@/i18n/provider";
import { followClipLinks } from "@/timeline/caption-link";
import { changedHumanFields, withHumanFields } from "@/timeline/human-fields";
import type { ElementRef, TimelineElement, VideoElement } from "@/timeline/types";
import { generateUUID } from "@/utils/id";
import { sameRetime } from "@/retime/ramp";
import { TICKS_PER_SECOND, type MediaTime } from "@/wasm";
import { readSceneSignal } from "../scene-cut-frames";
import { clipFrames, sceneCutsOfClip, SCENE_SENSITIVITY, SCENE_SHORTEST, splitClipAtTimes, type ClipFrames, type SceneSignal } from "../scene-cuts";

/** The video clip being split into shots, or null. */
export const useShotSplitRequest = create<{ clip: ElementRef | null }>(() => ({ clip: null }));

export type ShotCutMark = { at: MediaTime; skipped: boolean };
/** The cuts the open Split into shots dialog found, drawn on the clip in the timeline (`skipped`: unticked). */
export const useShotSplitPreview = create<{ elementId: string | null; cuts: ShotCutMark[] }>(() => ({ elementId: null, cuts: [] }));

/** Splits the clip at `times` as one Undo step; false when it changed since `read` (its frames were read then). */
export function applyShotSplit(editor: EditorCore, { clip, read, times }: { clip: ElementRef; read: VideoElement; times: MediaTime[] }): boolean {
	const before = editor.scenes.getActiveScene().tracks;
	const now = editor.timeline.getElementsWithTracks({ elements: [clip] })[0]?.element;
	// The cuts are where the picture changed when its frames were read: a clip moved, trimmed or sped up since is left alone.
	if (now?.type !== "video" || now.mediaId !== read.mediaId || now.startTime !== read.startTime || now.duration !== read.duration
		|| now.trimStart !== read.trimStart || !sameRetime(now.retime, read.retime)) return false;
	const human = !editor.command.isAgent;
	const result = splitClipAtTimes({
		tracks: before, trackId: clip.trackId, elementId: clip.elementId, times, newId: generateUUID,
		// As the editor's Split: each new part of an agent's clip is its own agent clip, and one a person splits keeps their new timing.
		partOf: (part: TimelineElement, index: number, original: VideoElement) => {
			if (!original.agentId) return part;
			const timing = changedHumanFields(original, part).filter((field) => field === "start" || field === "duration" || field === "trimStart");
			const marked = human ? withHumanFields(part, [...(original.humanFields ?? []), ...timing]) : part;
			return index === 0 ? marked : { ...marked, agentId: part.id };
		},
	});
	if (!result) return false;
	// Captions and transitions follow the pieces, as they do after Split.
	const after = followClipLinks({ before, after: result.tracks });
	editor.command.named("history.splitShots", () => editor.command.execute({
		command: new TracksSnapshotCommand({
			before, after, ripples: false,
			selectedElements: result.parts.map((elementId) => ({ trackId: clip.trackId, elementId })),
		}),
	}));
	return true;
}

export type ReadShots = typeof readSceneSignal;

/** Finds where a video clip changes shot, shows the cuts on it, and splits it there. Mounted once in the editor. */
export function ShotSplitHost({ read = readSceneSignal }: { read?: ReadShots }) {
	const clip = useShotSplitRequest((state) => state.clip);
	if (!clip) return null;
	return <ShotSplitDialog key={`${clip.trackId}:${clip.elementId}`} clip={clip} read={read} onClose={() => useShotSplitRequest.setState({ clip: null })} />;
}

type Reading =
	| { phase: "reading"; done: number; total: number }
	| { phase: "failed" }
	| { phase: "ready"; element: VideoElement; frames: ClipFrames; fps: FrameRate; signal: SceneSignal };

/** A timeline time as minutes, seconds and hundredths. */
function clock(time: MediaTime): string {
	const seconds = time / TICKS_PER_SECOND;
	const minutes = Math.floor(seconds / 60);
	return `${minutes}:${(seconds - minutes * 60).toFixed(2).padStart(5, "0")}`;
}

function ShotSplitDialog({ clip, read, onClose }: { clip: ElementRef; read: ReadShots; onClose: () => void }) {
	const { t } = useI18n();
	const editor = useEditor();
	const [reading, setReading] = useState<Reading>({ phase: "reading", done: 0, total: 0 });
	const [sensitivity, setSensitivity] = useState(String(SCENE_SENSITIVITY.default));
	const [shortest, setShortest] = useState(String(SCENE_SHORTEST.default));
	// Cuts the person unticked, by time: a cut keeps its time when the settings change.
	const [skipped, setSkipped] = useState<ReadonlySet<number>>(new Set());

	useEffect(() => {
		const controller = new AbortController();
		const element = editor.timeline.getElementsWithTracks({ elements: [clip] })[0]?.element;
		const project = editor.project.getActiveOrNull();
		const file = element?.type === "video" ? editor.media.getAssets().find(({ id }) => id === element.mediaId)?.file : undefined;
		if (element?.type !== "video" || !project || !file) {
			setReading({ phase: "failed" });
			return;
		}
		const fps = project.settings.fps;
		const frames = clipFrames(element, fps);
		setReading({ phase: "reading", done: 0, total: frames.times.length });
		read({
			file, times: frames.times, signal: controller.signal,
			onProgress: (done, total) => { if (!controller.signal.aborted) setReading({ phase: "reading", done, total }); },
		}).then(
			(signal) => { if (!controller.signal.aborted) setReading({ phase: "ready", element, frames, fps, signal }); },
			() => { if (!controller.signal.aborted) setReading({ phase: "failed" }); },
		);
		return () => controller.abort();
	}, [editor, clip, read]);

	const settings = useMemo(() => {
		const values = { sensitivity: sensitivity.trim() === "" ? NaN : Number(sensitivity), shortest: shortest.trim() === "" ? NaN : Number(shortest) };
		if (!(values.sensitivity >= SCENE_SENSITIVITY.min && values.sensitivity <= SCENE_SENSITIVITY.max)) return null;
		if (!(values.shortest >= SCENE_SHORTEST.min && values.shortest <= SCENE_SHORTEST.max)) return null;
		return values;
	}, [sensitivity, shortest]);
	const cuts = useMemo(
		() => (reading.phase === "ready" && settings ? sceneCutsOfClip({ signal: reading.signal, frames: reading.frames, fps: reading.fps, ...settings }) : []),
		[reading, settings],
	);
	const kept = cuts.filter((at) => !skipped.has(at));

	// The cuts show on the clip behind the dialog while it is open.
	useEffect(() => {
		useShotSplitPreview.setState({ elementId: clip.elementId, cuts: cuts.map((at) => ({ at, skipped: skipped.has(at) })) });
	}, [clip.elementId, cuts, skipped]);
	useEffect(() => () => useShotSplitPreview.setState({ elementId: null, cuts: [] }), []);

	const apply = () => {
		if (reading.phase !== "ready" || !kept.length) return;
		const done = applyShotSplit(editor, { clip, read: reading.element, times: kept });
		onClose();
		if (done) toast.success(t("shots.done", { count: kept.length + 1 }));
		else toast.error(t("shots.changed"));
	};
	const percent = reading.phase === "reading" && reading.total ? Math.round((100 * reading.done) / reading.total) : 0;

	return (
		<Dialog open onOpenChange={(open) => { if (!open) onClose(); }}>
			{/* Clear and high on the screen: the clip in the timeline below shows the cuts. */}
			<DialogContent className="top-[34%] sm:max-w-md" overlayClassName="bg-transparent backdrop-blur-none">
				<DialogHeader>
					<DialogTitle>{t("shots.title")}</DialogTitle>
					<DialogDescription>{t("shots.description")}</DialogDescription>
				</DialogHeader>
				{/* A form: Enter in a field splits. */}
				<form
					className="contents"
					onSubmit={(event) => {
						event.preventDefault();
						apply();
					}}
				>
					<DialogBody className="gap-3">
						{reading.phase === "reading" && (
							<div className="flex flex-col gap-1.5">
								<p role="status" className="text-muted-foreground text-sm">{t("shots.reading", { percent })}</p>
								<Progress value={percent} aria-label={t("shots.reading", { percent })} />
							</div>
						)}
						{reading.phase === "failed" && <p role="status" className="text-destructive text-sm">{t("shots.failed")}</p>}
						{reading.phase === "ready" && (
							<>
								<SliderField
									id="shots-sensitivity" label={t("shots.sensitivity")}
									min={SCENE_SENSITIVITY.min} max={SCENE_SENSITIVITY.max} step={SCENE_SENSITIVITY.step}
									value={sensitivity} shown={Number(sensitivity)} onChange={setSensitivity}
								/>
								<SliderField
									id="shots-shortest" label={t("shots.shortest")}
									min={SCENE_SHORTEST.min} max={3} step={SCENE_SHORTEST.step}
									value={shortest} shown={Number(shortest)} onChange={setShortest}
								/>
								<p role="status" className="text-muted-foreground text-sm">
									{!settings ? t("shots.invalid") : cuts.length ? t("shots.summary", { found: cuts.length, count: kept.length }) : t("shots.none")}
								</p>
								{cuts.length > 0 && (
									<ul data-shot-cuts className="-mx-1 flex max-h-48 flex-col overflow-y-auto">
										{cuts.map((at) => (
											<li key={at} className="flex items-center gap-2 px-1">
												<Checkbox
													id={`shot-cut-${at}`}
													checked={!skipped.has(at)}
													onCheckedChange={(checked) => setSkipped((previous) => {
														const next = new Set(previous);
														if (checked === true) next.delete(at);
														else next.add(at);
														return next;
													})}
												/>
												<Label htmlFor={`shot-cut-${at}`} className="flex-1 text-sm font-normal tabular-nums">{t("shots.cutAt", { time: clock(at) })}</Label>
												<Button type="button" variant="ghost" size="sm" onClick={() => editor.playback.seek({ time: at })}>{t("shots.show")}</Button>
											</li>
										))}
									</ul>
								)}
							</>
						)}
					</DialogBody>
					<DialogFooter>
						<Button type="button" variant="outline" onClick={onClose}>{t("common.cancel")}</Button>
						<Button type="submit" disabled={!kept.length}>{kept.length ? t("shots.apply", { count: kept.length + 1 }) : t("timeline.split")}</Button>
					</DialogFooter>
				</form>
			</DialogContent>
		</Dialog>
	);
}
