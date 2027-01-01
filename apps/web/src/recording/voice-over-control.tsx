"use client";

import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { Circle, Mic, RotateCcw, ScrollText, Square } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { usePortalContainer } from "@/components/ui/portal-container";
import { useEditor } from "@/editor/use-editor";
import { useI18n } from "@/i18n/provider";
import { useTightenPausesPreview } from "@/editing/components/tighten-pauses-dialog";
import { MicCheck, type MicVerdict } from "./mic-check";
import { COUNT_IN_CHOICES, type CountIn, type VoiceOver } from "./voice-over";
import { toast } from "sonner";
import { localizeErrorDetail } from "@/i18n/error-details";
import { downloadUrl, isTypableDOMElement } from "@/utils/browser";
import { useScriptPanel } from "./script-store";
import { isTake } from "./take-files";
import type { PausePlan } from "@/editing/tighten-pauses";
import { cn } from "@/utils/ui";

export function VoiceOverControl() {
	const { t } = useI18n();
	const editor = useEditor();
	const { voiceOver } = editor;
	useEditor((editor) => editor.scenes.getActiveSceneOrNull()?.id);
	const hasTakes = useEditor((editor) => editor.media.getAssets().some((asset) => asset.type === "audio" && isTake(asset.name)));
	const state = useSyncExternalStore(voiceOver.subscribe, voiceOver.getSnapshot, voiceOver.getServerSnapshot);
	const { phase, preferences } = state;
	// Shift+R records in a full-screen preview too: the take's panel shows there.
	const fullscreen = usePortalContainer();
	const label = t("shortcuts.action.record-voice-over");
	const capturing = voiceOver.isCapturing();
	const opening = voiceOver.isOpening();
	const open = phase === "setup" && !opening;
	const scriptOpen = useScriptPanel((panel) => panel.open);

	useEffect(() => () => voiceOver.closeSetup(), [voiceOver]);

	/** The takes as files: made from what is on disk, so the latest changes are written first. */
	const saveTakes = async () => {
		const id = editor.project.getActiveOrNull()?.metadata.id;
		if (!id) return;
		if (!(await editor.project.saveCurrentProject())) {
			toast.error(t("recording.takesUnsaved"), { description: localizeErrorDetail(editor.save.getLastError(id) ?? "", t) || t("projects.retrySave") });
			return;
		}
		downloadUrl({ url: `/api/storage/projects/${encodeURIComponent(id)}/takes`, filename: "" });
		toast(t("recording.takesStarted"), { description: t("recording.takesStartedHint") });
	};

	// While a take is recorded, Backspace is for a line misread: the hands stay on the keyboard, and no clip is deleted.
	useEffect(() => {
		if (phase !== "recording") return;
		const onKey = (event: KeyboardEvent) => {
			if (event.key !== "Backspace" || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey || isTypableDOMElement({ element: event.target as HTMLElement })) return;
			event.preventDefault();
			event.stopImmediatePropagation();
			if (!event.repeat) voiceOver.startOver();
		};
		window.addEventListener("keydown", onKey, true);
		return () => window.removeEventListener("keydown", onKey, true);
	}, [phase, voiceOver]);

	const triggerRef = useRef<HTMLButtonElement>(null);
	const panelRef = useRef<HTMLDivElement>(null);
	const lastPhase = useRef(phase);
	// Takes and recovery ask for a choice: focus goes to the panel, which sits at the end of the page
	// (or to the Script panel's button), and back to the mic button once it closes, instead of to the top of the page.
	useEffect(() => {
		const previous = lastPhase.current;
		lastPhase.current = phase;
		if (phase === "review" || phase === "recovery") {
			// With the script open, its own button keeps the take and shows the next line.
			const next = phase === "review" ? document.querySelector<HTMLElement>("[data-script-keep-next]") : null;
			(next ?? panelRef.current?.querySelector<HTMLElement>("[data-voice-over-primary]"))?.focus();
		} else if (phase === "idle" && (previous === "review" || previous === "recovery")) {
			const active = document.activeElement;
			if (!active || active === document.body) triggerRef.current?.focus();
		}
	}, [phase]);

	return (
		<>
			<Popover open={open} onOpenChange={(next) => {
				if (next) voiceOver.toggle();
				else voiceOver.closeSetup();
			}}>
				<PopoverTrigger asChild>
					<Button ref={triggerRef} variant={open ? "secondary" : "text"} size="icon" aria-label={label} title={label}
						className={capturing ? "text-red-500" : undefined}
						disabled={phase === "saving" || phase === "recovery"}>
						<Mic />
					</Button>
				</PopoverTrigger>
				<PopoverContent align="start" side="top" className="grid w-72 gap-3">
					<label className="grid gap-1.5 text-sm">
						{t("recording.microphone")}
						<select
							className="bg-background border-input min-w-0 w-full rounded-md border px-2 py-1.5"
							value={preferences.deviceId}
							disabled={!state.ready && !state.error}
							onChange={(event) => voiceOver.changePreferences({ deviceId: event.target.value })}
						>
							<option value="">{!preferences.deviceId && state.ready && state.micName ? t("recording.defaultMicrophoneNamed", { name: state.micName }) : t("recording.defaultMicrophone")}</option>
							{state.devices.filter(({ deviceId }) => deviceId && deviceId !== "default").map((device, index) => (
								<option key={device.deviceId} value={device.deviceId}>
									{device.label || t("recording.numberedMicrophone", { number: index + 1 })}
								</option>
							))}
						</select>
					</label>
					<LevelMeter voiceOver={voiceOver} />
					{state.ready && <MicVerdictLine key={preferences.deviceId} voiceOver={voiceOver} />}
					<Button variant="outline" size="sm" aria-pressed={scriptOpen} data-script-toggle
						onClick={() => useScriptPanel.setState({ open: !scriptOpen })}>
						{t(scriptOpen ? "script.hide" : "script.show")}
					</Button>
					{hasTakes && <Button variant="outline" size="sm" data-save-takes onClick={() => void saveTakes()}>{t("recording.saveTakes")}</Button>}
					<label className="flex items-center gap-2 text-sm">
						<input type="checkbox" checked={preferences.muteProject}
							onChange={(event) => voiceOver.changePreferences({ muteProject: event.target.checked })} />
						{t("recording.muteProject")}
					</label>
					<label className="flex items-center justify-between gap-2 text-sm">
						{t("recording.countInSetting")}
						<select
							className="bg-background h-7 rounded border px-2 text-sm"
							value={preferences.countIn}
							onChange={(event) => voiceOver.changePreferences({ countIn: Number(event.target.value) as CountIn })}
						>
							{COUNT_IN_CHOICES.map((seconds) => (
								<option key={seconds} value={seconds}>{seconds === 0 ? t("recording.countInNone") : t("recording.countInSeconds", { seconds })}</option>
							))}
						</select>
					</label>
					<label className="flex items-center gap-2 text-sm">
						<input type="checkbox" checked={preferences.noiseSuppression}
							onChange={(event) => voiceOver.changePreferences({ noiseSuppression: event.target.checked })} />
						{t("recording.noiseReduction")}
					</label>
					{state.error && <p role="alert" className="text-destructive text-sm">{t(state.error)}</p>}
					{!state.ready && !state.error && (
						<p role="status" className="text-muted-foreground text-sm">{t("recording.connecting")}</p>
					)}
					{state.error ? (
						<Button variant="outline" onClick={() => voiceOver.retryMicrophone()}>{t("recording.retry")}</Button>
					) : (
						<Button variant="destructive" size="lg" disabled={!state.ready} onClick={() => voiceOver.record()}>
							<Circle className="fill-current" /> {t("recording.record")}
						</Button>
					)}
				</PopoverContent>
			</Popover>
			{phase !== "idle" && !open && createPortal(
				<div ref={panelRef} className="bg-popover text-popover-foreground fixed right-4 bottom-4 z-40 grid w-72 max-w-[calc(100vw-2rem)] gap-2.5 rounded-md border p-3 shadow-lg"
					role="region" aria-label={label}
					onKeyDown={(event) => {
						// Escape in review keeps the take and closes, like Done.
						if (event.key === "Escape" && phase === "review") {
							event.preventDefault();
							voiceOver.done();
						}
					}}>
					{(opening || (capturing && phase !== "recording")) && (
						<div className="flex items-center justify-between gap-3">
							<span role="status" className="text-sm font-medium">
								{phase === "starting" ? t("recording.starting") : state.ready
									? t("recording.countIn", { count: state.count }) : t("recording.connecting")}
							</span>
							<Button variant="outline" size="sm" onClick={() => voiceOver.stop()}>{t("recording.stop")}</Button>
						</div>
					)}
					{phase === "recording" && (
						<>
							<div className="flex items-center justify-between gap-2">
								<span role="status" className="flex items-center gap-2 text-sm font-medium">
									<Circle className="size-2.5 fill-red-500 text-red-500" /> {t("recording.recording")}
								</span>
								<Elapsed startedAt={state.startedAt} />
							</div>
							<LevelMeter voiceOver={voiceOver} />
							<Button variant="destructive" size="sm" onClick={() => voiceOver.stop()}>
								<Square className="fill-current" /> {t("recording.stop")}
							</Button>
							{/* A click leaves the focus where it was: Enter still stops the take. */}
							<Button variant="outline" size="sm" data-start-over title={t("recording.startOverHint")} onMouseDown={(event) => event.preventDefault()} onClick={() => voiceOver.startOver()}>
								<RotateCcw /> {t("recording.startOver")}
								<kbd className="text-muted-foreground font-sans text-xs">Backspace</kbd>
							</Button>
						</>
					)}
					{(phase === "count-in" || phase === "recording") && state.micName && (
						<p className="text-muted-foreground flex items-center gap-1.5 text-xs" data-mic-name>
							<Mic className="size-3 shrink-0" aria-hidden="true" />
							<span className="sr-only">{t("recording.microphone")}</span>
							<span className="truncate" title={state.micName}>{state.micName}</span>
						</p>
					)}
					{capturing && <MicVerdictLine voiceOver={voiceOver} problemsOnly />}
					{phase === "saving" && <p role="status" className="text-sm">{t("recording.saving")}</p>}
					{phase === "review" && (
						<>
							<div className="text-sm font-medium">{t("recording.voiceOverTakes")}</div>
							<div className="flex max-h-24 flex-wrap gap-1 overflow-auto">
								{state.takes.map(({ mediaId }, index) => (
									<Button key={mediaId} size="sm" variant={mediaId === state.activeTake ? "default" : "outline"}
										aria-pressed={mediaId === state.activeTake} onClick={() => voiceOver.swap(mediaId)}>
										{t("recording.take", { number: index + 1 })}
									</Button>
								))}
							</div>
							{state.problem && <p className="text-sm">{t(state.problem === "loud" ? "recording.takeLoud" : "recording.takeQuiet")}</p>}
							{state.pauses && <TightenTake voiceOver={voiceOver} pauses={state.pauses} on={preferences.tighten} />}
							<div className="flex justify-end gap-2">
								<Button size="sm" variant="outline" onClick={() => voiceOver.retake()}>{t("recording.retake")}</Button>
								<Button size="sm" data-voice-over-primary onClick={() => voiceOver.done()}>{t("recording.done")}</Button>
							</div>
						</>
					)}
					{phase === "recovery" && (
						<>
							{state.error && <p role="alert" className="text-sm">{t(state.error)}</p>}
							{state.error === "recording.unfinishedTake" && !voiceOver.canRetry() && <p className="text-sm">{t("recording.takeInMemory")}</p>}
							<div className="flex justify-end gap-2">
								{voiceOver.canRetry() && (
									<Button size="sm" variant="outline" data-retry-take onClick={() => voiceOver.retryTake()}>{t(state.error === "recording.unfinishedTake" ? "recording.addTake" : "recording.retry")}</Button>
								)}
								<Button size="sm" variant="ghost" onClick={voiceOver.discard}>{t(state.error === "recording.wavSaved" ? "common.close" : "recording.discard")}</Button>
								<Button size="sm" data-voice-over-primary onClick={voiceOver.saveWav}>{t("recording.saveWav")}</Button>
							</div>
						</>
					)}
				</div>,
				fullscreen ?? document.body,
			)}
		</>
	);
}

function LevelMeter({ voiceOver }: { voiceOver: VoiceOver }) {
	const { t } = useI18n();
	const meter = useRef<HTMLMeterElement>(null);
	useEffect(() => voiceOver.subscribeLevel((peak) => {
		if (meter.current) meter.current.value = Math.min(1, Math.sqrt(peak));
	}), [voiceOver]);
	return <meter ref={meter} min={0} max={1} high={0.9} optimum={0.6} defaultValue={0}
		className="h-3 w-full" aria-label={t("recording.inputLevel")} />;
}

/** Says whether the microphone hears the person; during a take only what is wrong, as its text is read meanwhile. */
export function MicVerdictLine({ voiceOver, problemsOnly = false }: { voiceOver: VoiceOver; problemsOnly?: boolean }) {
	const { t } = useI18n();
	const [verdict, setVerdict] = useState<MicVerdict>("listening");
	useEffect(() => {
		const check = new MicCheck();
		return voiceOver.subscribeLevel((peak) => setVerdict(check.read(peak, performance.now())));
	}, [voiceOver]);
	const problem = verdict === "silent" || verdict === "loud";
	// Nobody speaks during the count-in: a soft sound is told in the setup, and of the finished take.
	const shown = problem || !problemsOnly;
	return (
		<p role="status" data-mic-check={verdict} className={cn("text-sm", !shown && "sr-only", problem ? "text-destructive" : "text-muted-foreground")}>
			{shown ? t(`recording.check.${verdict}`) : ""}
		</p>
	);
}

/** Shortens the take's pauses once it is kept: what would be cut is shaded on the take meanwhile. */
function TightenTake({ voiceOver, pauses, on }: { voiceOver: VoiceOver; pauses: PausePlan; on: boolean }) {
	const { t } = useI18n();
	useEffect(() => {
		if (!on) return;
		useTightenPausesPreview.setState({ cuts: pauses.cuts });
		return () => useTightenPausesPreview.setState({ cuts: [] });
	}, [on, pauses]);
	const seconds = pauses.removed.toLocaleString(undefined, { maximumFractionDigits: 1 });
	return (
		<label className="flex items-start gap-2 text-sm">
			<input type="checkbox" className="mt-1" checked={on} data-tighten-take onChange={(event) => voiceOver.setTighten(event.target.checked)} />
			<span>
				{t("recording.tighten")}
				<span className="text-muted-foreground block text-xs">
					{pauses.cuts.length ? t("pauses.summary", { count: pauses.cuts.length, seconds }) : t("pauses.none")}
				</span>
			</span>
		</label>
	);
}

function Elapsed({ startedAt }: { startedAt: number }) {
	const text = useRef<HTMLSpanElement>(null);
	useEffect(() => {
		const tick = () => {
			const seconds = Math.floor((performance.now() - startedAt) / 1000);
			const format = (value: number) => String(value).padStart(2, "0");
			if (text.current) text.current.textContent = `${format(Math.floor(seconds / 60))}:${format(seconds % 60)}`;
		};
		const timer = setInterval(tick, 1000);
		tick();
		return () => clearInterval(timer);
	}, [startedAt]);
	return <span ref={text} className="font-mono text-sm tabular-nums">00:00</span>;
}

/** The Script panel's toggle on the timeline toolbar, next to the microphone. */
export function ScriptToggle() {
	const { t } = useI18n();
	const open = useScriptPanel((panel) => panel.open);
	return (
		<Button
			variant={open ? "secondary" : "text"}
			size="icon"
			aria-pressed={open}
			aria-label={t(open ? "script.hide" : "script.show")}
			title={t(open ? "script.hide" : "script.show")}
			data-script-toolbar-toggle
			onClick={() => useScriptPanel.setState({ open: !open })}
		>
			<ScrollText />
		</Button>
	);
}

/**
 * Recording from the Script panel, with one button that stays in its place: it records the line on screen
 * (the microphone opens by itself), stops, and then keeps the take, moves the playhead to its end and calls
 * `onNext` to show the next line. So line after line is recorded by pressing the same spot, or Enter.
 * Start over, beside it while recording, drops a misread line and goes on; Retake records it again afterwards.
 */
export function ScriptRecordControls({ onNext }: { onNext: () => void }) {
	const { t } = useI18n();
	const { voiceOver } = useEditor();
	const state = useSyncExternalStore(voiceOver.subscribe, voiceOver.getSnapshot, voiceOver.getServerSnapshot);
	const { phase } = state;
	const capturing = voiceOver.isCapturing();
	const review = phase === "review";
	const saving = phase === "saving";
	const opening = voiceOver.isOpening();
	return (
		<>
			<Button
				size="sm"
				variant={capturing ? "destructive" : review ? "default" : "text"}
				className={cn("gap-1.5", (saving || opening) && "text-muted-foreground")}
				data-control-keys="enter"
				{...(review ? { "data-script-keep-next": "" } : { "data-script-record": "", "aria-pressed": capturing })}
				// Not `disabled` meanwhile: the button would lose the focus.
				aria-disabled={saving || opening || undefined}
				disabled={phase === "recovery"}
				onClick={() => {
					if (saving || opening) return;
					if (!review) voiceOver.recordNow();
					else if (voiceOver.keepAndNext()) onNext();
				}}
			>
				{review || saving ? null : capturing ? <Square className="size-3 fill-current" /> : <Circle className="size-3 fill-red-500 text-red-500" />}
				{review ? t("recording.keepAndNext")
					: saving ? t("recording.saving")
					: opening ? t("recording.connecting")
					: phase === "count-in" ? t("recording.countIn", { count: state.count })
					: phase === "recording" ? t("recording.stop")
					: t("recording.record")}
			</Button>
			{phase === "recording" && (
				<Button size="sm" variant="text" data-start-over title={t("recording.startOverHint")} onMouseDown={(event) => event.preventDefault()} onClick={() => voiceOver.startOver()}>{t("recording.startOver")}</Button>
			)}
			{review && <Button size="sm" variant="text" onClick={() => voiceOver.retake()}>{t("recording.retake")}</Button>}
		</>
	);
}
