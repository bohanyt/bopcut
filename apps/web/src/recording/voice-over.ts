import type { EditorCore } from "@/core";
import { editorActivity } from "@/agent/review-activity-client";
import type { MediaImportSession } from "@/core/managers/media-manager";
import { getBrowserTranslator } from "@/i18n/browser";
import { en } from "@/i18n/en";
import { ID_NAMES } from "@/i18n/id-names";
import type { MediaTime } from "@/wasm";
import type { TimelineElement } from "@/timeline";
import { addMediaTime, mediaTimeFromSeconds } from "@/wasm";
import { isTimelineGestureActive } from "@/timeline/gesture-state";
import { applyPausePlan } from "@/editing/apply-pause-plan";
import { lastPauseOptions } from "@/editing/pause-options";
import { planTightenPauses, type PausePlan } from "@/editing/tighten-pauses";
import { frameRateToFloat } from "@/fps/utils";
import { downloadBlob } from "@/utils/browser";
import { toast } from "sonner";
import { takeSound, type TakeSound } from "./mic-check";
import { Microphone, microphoneError, microphoneName, type MicrophoneInput, type OpenMicrophone } from "./microphone";
import { findUneditedTake, placeTake, placeTakeCommand, type PlacedTake, type TakeAsset } from "./take-placement";
import { alignedStartFrame, trimPcmStart, wavParts } from "./wav";
import { unfinishedTakes, type KeptTake, type UnfinishedTakes } from "./unfinished-take";
import { scriptLineInView, showScriptLine, takeNameWithLines, takeNumber, useScriptPanel } from "./script-store";
import { requestTakeWords } from "./take-words";

/** Seconds counted before a take starts: 0 starts at once (recording line after line from the script). */
export const COUNT_IN_CHOICES = [0, 1, 3] as const;
export type CountIn = (typeof COUNT_IN_CHOICES)[number];
type Preferences = {
	deviceId: string; muteProject: boolean; noiseSuppression: boolean; countIn: CountIn;
	/** Shorten the pauses of a take when it is kept. */
	tighten: boolean;
};
type Scope = MediaImportSession & { sceneId: string };
type Session = {
	scope: Scope; startTime: MediaTime; takes: TakeAsset[]; anchors: PlacedTake[];
	/** What each take sounds like, by media ID. */
	sounds: Map<string, TakeSound>;
};
/**
 * The lowest take number no media name uses, in any language: `Voice 3`, `Voice 3.wav` and
 * `Voice 3 · A03–A05` all take 3.
 */
export function nextTakeNumber(names: string[], templates: string[]): number {
	const taken = new Set(names.map((name) => takeNumber(name, templates)));
	let number = 1;
	while (taken.has(number)) number++;
	return number;
}

type PendingTake = { session: Session; file: File; duration: MediaTime; silent: boolean; sound: TakeSound; name: string; asset?: TakeAsset; saving?: Promise<void>;
	/** The same take in the browser's storage, until it is in the project or not wanted. */
	kept?: KeptTake;
	/** The page closed while it was recorded: it was found in the browser's storage. */
	found?: boolean;
};
type Phase = "idle" | "setup" | "count-in" | "starting" | "recording" | "saving" | "review" | "recovery";
type ErrorKey = ReturnType<typeof microphoneError>;

type Snapshot = {
	phase: Phase;
	preferences: Preferences;
	devices: MediaDeviceInfo[];
	ready: boolean;
	/** The microphone that is open, or was for the last take. */
	micName: string;
	error: ErrorKey | null;
	count: number;
	startedAt: number;
	takes: TakeAsset[];
	activeTake?: string;
	/** What is wrong with how loud the take under review is. */
	problem: TakeSound["problem"];
	/** The pauses of the take under review that would be shortened, with the lengths last used. */
	pauses: PausePlan | null;
};

const key = "opencut-voice-over";
const recoveryToast = "voice-over-recovery";
/** At most this much of a take is lost when the page is gone without a word. */
const KEEP_MS = 1000;
const initialPreferences: Preferences = { deviceId: "", muteProject: true, noiseSuppression: false, countIn: 3, tighten: false };
const initialSnapshot: Snapshot = {
	phase: "idle", preferences: initialPreferences, devices: [], ready: false, micName: "", error: null,
	count: 3, startedAt: 0, takes: [], problem: null, pauses: null,
};

function readPreferences(): Preferences {
	try {
		const stored = JSON.parse(localStorage.getItem(key) ?? "{}");
		return {
			deviceId: typeof stored.deviceId === "string" ? stored.deviceId : "",
			muteProject: stored.muteProject !== false,
			noiseSuppression: stored.noiseSuppression === true,
			countIn: (COUNT_IN_CHOICES as readonly number[]).includes(stored.countIn) ? stored.countIn : 3,
			tighten: stored.tighten === true,
		};
	} catch {
		return initialPreferences;
	}
}

export class VoiceOver {
	private state = initialSnapshot;
	private listeners = new Set<() => void>();
	private levelListeners = new Set<(level: number) => void>();
	private captureScope: Scope | null = null;
	private mic: MicrophoneInput | null = null;
	private opening: AbortController | null = null;
	private timer?: ReturnType<typeof setTimeout>;
	private releaseMute?: () => void;
	private releaseActivity?: () => void;
	private session: Session | null = null;
	private trimFrames = 0;
	private isStartingOver = false;
	/** A picked microphone that was not there: said once, not at every take, until it was back. */
	private missedMic = "";
	private pending: PendingTake | null = null;
	/** The take being recorded as it goes to the browser's storage, and how many pieces of it are there. */
	private keeping: { mic: MicrophoneInput; take: KeptTake; pieces: number; timer: ReturnType<typeof setInterval> } | null = null;
	/** The project whose unfinished take was looked for. */
	private lookedIn = "";
	/** The script line on screen when the take started (Script panel open). */
	private scriptFrom: string | null = null;
	/** Where in the script that is. */
	private scriptLine = 0;
	private finishing: Promise<void> | null = null;
	/** The clips of the takes the person kept since the page opened. */
	readonly kept = new Set<string>();
	private preferredTracks = new Map<string, string>();
	private unsubscribers: (() => void)[];
	private guardAttached = false;
	private disposed = false;
	/** Record as soon as the microphone is ready (the Script panel's one-press Record). */
	private autoRecord = false;

	constructor(
		private editor: EditorCore,
		private openMicrophone: OpenMicrophone = Microphone.open,
		private countInMs = 1000,
		private saveTimeoutMs = 20_000,
		private unfinished: UnfinishedTakes = unfinishedTakes,
		private keepMs = KEEP_MS,
	) {
		this.unsubscribers = [
			editor.playback.onPlaybackInterrupt(() => {
				if (this.isCapturing() && !this.isStartingOver) void this.stop();
			}),
			editor.scenes.subscribe(this.scopeChanged),
			editor.project.subscribe(this.scopeChanged),
			editor.media.subscribe(this.lookForUnfinished),
		];
	}

	subscribe = (listener: () => void) => {
		this.listeners.add(listener);
		return () => this.listeners.delete(listener);
	};

	subscribeLevel = (listener: (level: number) => void) => {
		this.levelListeners.add(listener);
		return () => { this.levelListeners.delete(listener); };
	};

	getSnapshot = () => this.state;
	getServerSnapshot = () => initialSnapshot;

	isCapturing(): boolean {
		return ["count-in", "starting", "recording"].includes(this.state.phase);
	}

	/** The microphone is being opened for a recording that then starts by itself: there is nothing to set up. */
	isOpening(): boolean {
		return this.state.phase === "setup" && this.autoRecord;
	}

	/**
	 * One press to record (the Script panel's button): opens the microphone if needed and starts as soon
	 * as it is ready; a second press stops. In review it does nothing: the take is kept or retaken first.
	 */
	recordNow(): void {
		if (this.isCapturing()) {
			void this.stop();
			return;
		}
		if (this.state.phase === "setup" && this.state.ready) {
			this.record();
			return;
		}
		if (this.state.phase === "idle") {
			this.autoRecord = true;
			this.openSetup();
			// openSetup may refuse (no project, a take still saving): then nothing starts later either.
			if ((this.state as Snapshot).phase !== "setup") this.autoRecord = false;
		}
	}

	/**
	 * Keeps the take under review and moves the playhead to its end, ready for the next line. False
	 * when there is no take to keep.
	 */
	keepAndNext(): boolean {
		if (this.state.phase !== "review" || !this.session) return false;
		const kept = this.keep();
		const tracks = this.editor.scenes.getActiveScene().tracks;
		const last = [...tracks.overlay, tracks.main, ...tracks.audio]
			.flatMap((track): TimelineElement[] => track.elements)
			.filter((element) => kept.has(element.id))
			.reduce<TimelineElement | null>((end, element) => (!end || element.startTime > end.startTime ? element : end), null);
		if (last) {
			this.editor.playback.seek({ time: addMediaTime({ a: last.startTime, b: last.duration }) });
			this.editor.playback.revealPlayhead();
		}
		return true;
	}

	toggle(): void {
		if (this.isCapturing()) void this.stop();
		else if (this.state.phase === "setup") this.closeSetup();
		// In review the toggle closes the panel and keeps the take, like Done; the next press opens a new recording.
		else if (this.state.phase === "review") this.done();
		else if (this.state.phase === "idle") this.openSetup();
	}

	openSetup(): void {
		const scope = this.getScope();
		if (!scope || this.pending || this.finishing) return;
		this.session = null;
		this.captureScope = scope;
		this.update({ phase: "setup", preferences: readPreferences(), takes: [], activeTake: undefined });
		void this.connect();
	}

	closeSetup(): void {
		this.autoRecord = false;
		if (this.state.phase === "setup") this.leaveCapture();
	}

	changePreferences(change: Partial<Preferences>): void {
		if (this.state.phase !== "setup") return;
		this.savePreferences(change);
		if (change.deviceId !== undefined || change.noiseSuppression !== undefined) void this.connect();
	}

	/** Whether the take under review, and those after it, get their pauses shortened once they are kept. */
	setTighten(tighten: boolean): void {
		this.savePreferences({ tighten });
	}

	private savePreferences(change: Partial<Preferences>): void {
		const preferences = { ...this.state.preferences, ...change };
		this.update({ preferences });
		try {
			localStorage.setItem(key, JSON.stringify(preferences));
		} catch {
			// Recording also works when browser storage is blocked.
		}
	}

	retryMicrophone(): void {
		if (this.state.phase === "setup") void this.connect();
	}

	record(): void {
		if (this.state.phase !== "setup" || !this.state.ready || !this.captureScope) return;
		this.session = {
			scope: this.captureScope, startTime: this.editor.playback.getCurrentTime(), takes: [], anchors: [], sounds: new Map(),
		};
		this.beginCountIn();
	}

	retake(): void {
		if (this.state.phase !== "review" || !this.session || !this.isCurrent(this.session.scope)) return;
		this.captureScope = this.session.scope;
		this.editor.playback.pause();
		this.editor.playback.seek({ time: this.session.startTime });
		this.editor.playback.revealPlayhead();
		this.update({ phase: "count-in", count: Math.max(1, this.state.preferences.countIn), ready: false, error: null });
		void this.connect().then(() => {
			if (this.state.phase === "count-in" && this.mic) this.beginCountIn();
		});
	}

	/** Misread: the take goes on from here as if it began now, at the same spot of the timeline. What was said so far is dropped. */
	startOver(): void {
		const { mic, session } = this;
		if (this.state.phase !== "recording" || !mic || !session || !this.isCurrent(session.scope)) return;
		const { playback } = this.editor;
		this.isStartingOver = true;
		try {
			playback.pause();
			playback.seek({ time: session.startTime });
		} finally {
			this.isStartingOver = false;
		}
		playback.revealPlayhead();
		// All of the take is read again, so the script goes back to the line it began with.
		showScriptLine(this.scriptLine);
		this.trimFrames = 0;
		mic.restart((firstFrame) => {
			if (this.state.phase === "recording" && this.mic === mic) this.begin(mic, session, firstFrame);
		});
	}

	swap(mediaId: string): void {
		const session = this.session;
		if (this.state.phase !== "review" || !session || !this.isCurrent(session.scope)) return;
		const take = session.takes.find((asset) => asset.mediaId === mediaId);
		if (!take || this.state.activeTake === mediaId) return;
		try {
			this.insert(session, take);
			this.updateReview();
		} catch {
			toast.error(getBrowserTranslator()("recording.swapFailed"));
		}
	}

	done(): void {
		if (this.state.phase === "review") this.keep();
	}

	/** Ends the review with the take on the timeline, its pauses shortened when asked. Gives the take's clips. */
	private keep(): ReadonlySet<string> {
		const placed = this.session?.anchors[0]?.element;
		const kept = new Set(placed && [placed.id]);
		const clips = () => this.editor.scenes.getActiveSceneOrNull()?.tracks.audio.flatMap((track): TimelineElement[] => track.elements) ?? [];
		const before = new Set(clips().map(({ id }) => id));
		// Cut at its pauses, the take goes on in new clips.
		if (this.state.preferences.tighten && this.tighten()) {
			for (const { id } of clips()) if (!before.has(id)) kept.add(id);
		}
		for (const id of kept) this.kept.add(id);
		this.session = null;
		this.update({ phase: "idle", takes: [], activeTake: undefined, problem: null, pauses: null });
		return kept;
	}

	/** Shortens the pauses of the take under review, as an Undo step of its own. */
	private tighten(): boolean {
		if (!this.session || !this.isCurrent(this.session.scope)) return false;
		if (this.editor.timeline.isPreviewActive() || isTimelineGestureActive()) return false;
		const plan = this.planPauses();
		return !!plan && applyPausePlan(this.editor, plan);
	}

	/** The pauses of the take under review as it was placed; null once the person changed that clip. */
	private planPauses(): PausePlan | null {
		const session = this.session;
		const project = this.editor.project.getActiveOrNull();
		if (!session || !project) return null;
		const tracks = this.editor.scenes.getActiveScene().tracks;
		const take = findUneditedTake(tracks, session.anchors);
		const sound = take && session.sounds.get(take.element.mediaId);
		if (!sound) return null;
		return planTightenPauses({
			tracks, fps: frameRateToFloat(project.settings.fps), options: lastPauseOptions(),
			takes: [{ trackId: take.trackId, elementId: take.element.id, summary: sound.levels }],
		});
	}

	stop(): Promise<void> | null {
		if (this.state.phase === "count-in" || this.state.phase === "starting") {
			this.leaveCapture();
			return null;
		}
		if (this.isOpening()) this.closeSetup();
		if (this.finishing) return this.finishing;
		if (this.state.phase !== "recording" || !this.mic || !this.session) return null;
		const mic = this.mic;
		const session = this.session;
		const trimFrames = this.trimFrames;
		this.update({ phase: "saving" });
		const finishing = this.finished(mic, session, trimFrames);
		this.finishing = finishing;
		void finishing.finally(() => {
			if (this.finishing === finishing) this.finishing = null;
		});
		return finishing;
	}

	finishForNavigation(): Promise<void> | null {
		this.closeSetup();
		return this.stop();
	}

	canRetry(): boolean {
		const scope = this.pending?.session.scope;
		const current = this.getScope();
		return !!scope && !this.pending?.silent && current?.projectId === scope.projectId && current.sceneId === scope.sceneId;
	}

	async retryTake(): Promise<void> {
		const pending = this.pending;
		const scope = this.getScope();
		if (this.state.phase !== "recovery" || !this.canRetry() || !pending || !scope) return;
		pending.session.scope = scope;
		this.update({ phase: "saving" });
		toast.dismiss(recoveryToast);
		const finishing = this.saveTake(pending);
		this.finishing = finishing;
		try {
			await finishing;
		} finally {
			if (this.finishing === finishing) this.finishing = null;
		}
	}

	saveWav = (): void => {
		const pending = this.pending;
		if (this.state.phase !== "recovery" || !pending) return;
		const { file } = pending;
		downloadBlob({ blob: file, filename: file.name });
		// The browser does not say whether the file arrived (a full disk, Cancel in its Save dialog), and this may be the
		// only copy: it stays here until the person closes the panel.
		toast.dismiss(recoveryToast);
		this.update({ error: "recording.wavSaved" });
	};

	/** Closes the recovery panel: the take was saved as a file, is silent, or is not wanted. */
	discard = (): void => {
		const pending = this.pending;
		if (this.state.phase !== "recovery" || !pending) return;
		this.leaveRecovery(pending);
	};

	private leaveRecovery(pending: PendingTake): void {
		this.pending = null;
		void pending.kept?.remove();
		toast.dismiss(recoveryToast);
		this.leaveCapture();
		// The take left as a file or was dropped: a write that is still running or landed late must not stay in the bin.
		void (pending.saving ?? Promise.resolve()).catch(() => {}).then(() => {
			if (!pending.asset || this.disposed) return;
			this.editor.media.discardUnusedAsset({ projectId: pending.session.scope.projectId, id: pending.asset.mediaId });
		});
	}

	dispose(): void {
		this.disposed = true;
		this.stopKeeping()?.release();
		this.pending?.kept?.release();
		this.unsubscribers.forEach((unsubscribe) => unsubscribe());
		this.leaveCapture();
	}

	private async connect(): Promise<void> {
		this.disconnect();
		const opening = new AbortController();
		this.opening = opening;
		const { signal } = opening;
		this.update({ ready: false, error: null });
		const options = this.state.preferences;
		const open = (deviceId: string) => this.openMicrophone(
			{ deviceId, noiseSuppression: options.noiseSuppression }, signal,
			(peak) => { if (!signal.aborted) this.levelListeners.forEach((fn) => fn(peak)); },
			() => { if (!signal.aborted) this.microphoneLost(); },
		);
		try {
			const mic = await open(options.deviceId).catch((error) => {
				// A previously selected input may have been unplugged while the editor was closed.
				if (!signal.aborted && options.deviceId && microphoneError(error) === "recording.noMicrophone") return open("");
				throw error;
			});
			if (signal.aborted) return mic.close();
			this.mic = mic;
			// Device names become available after opening the stream.
			const devices = await navigator.mediaDevices?.enumerateDevices().catch(() => []);
			if (signal.aborted) return;
			const inputs = (devices ?? []).filter(({ kind }) => kind === "audioinput");
			const micName = microphoneName(mic, inputs);
			// The chosen one is gone: said, as a take from another microphone sounds different.
			if (mic.deviceId === options.deviceId) this.missedMic = "";
			else if (options.deviceId && micName && this.missedMic !== options.deviceId) {
				this.missedMic = options.deviceId;
				toast.warning(getBrowserTranslator()("recording.otherMicrophone", { name: micName }));
			}
			this.update({ ready: true, devices: inputs, micName,
				preferences: { ...this.state.preferences, deviceId: options.deviceId && mic.deviceId === options.deviceId ? mic.deviceId : "" },
			});
			// Opened by the Script panel's Record: start now that the microphone is ready.
			if (this.autoRecord && this.state.phase === "setup") {
				this.autoRecord = false;
				this.record();
			}
		} catch (error) {
			if (signal.aborted) return;
			this.autoRecord = false;
			const message = microphoneError(error);
			// Another microphone may do: they are listed, so that one can be chosen.
			const devices = await navigator.mediaDevices?.enumerateDevices().catch(() => []);
			if (signal.aborted) return;
			if (this.state.phase === "setup") this.update({ ready: false, error: message, devices: (devices ?? []).filter(({ kind }) => kind === "audioinput") });
			else {
				toast.error(getBrowserTranslator()(message));
				this.leaveCapture();
			}
		}
	}

	private beginCountIn(): void {
		if (this.editor.playback.getIsPlaying()) this.editor.playback.pause();
		const count = this.state.preferences.countIn;
		if (count === 0) {
			this.startCapture();
			return;
		}
		this.update({ phase: "count-in", count });
		const tick = () => {
			if (this.state.phase !== "count-in") return;
			if (this.state.count === 1) this.startCapture();
			else {
				this.update({ count: this.state.count - 1 });
				this.timer = setTimeout(tick, this.countInMs);
			}
		};
		this.timer = setTimeout(tick, this.countInMs);
	}

	private startCapture(): void {
		const mic = this.mic;
		const session = this.session;
		if (!mic || !session || !this.isCurrent(session.scope)) return this.leaveCapture();
		this.update({ phase: "starting" });
		const activity = editorActivity();
		if (activity) {
			void activity.then((release) => {
				if (this.state.phase !== "starting" || this.session !== session || this.mic !== mic) { release?.(); return; }
				if (!release) {
					toast.error(getBrowserTranslator()("recording.reviewRunning"));
					this.leaveCapture();
					return;
				}
				this.releaseActivity = release;
				this.beginCapture(mic, session);
			});
		} else this.beginCapture(mic, session);
	}

	private beginCapture(mic: MicrophoneInput, session: Session): void {
		this.timer = setTimeout(() => {
			toast.error(getBrowserTranslator()("recording.silentStart"));
			this.leaveCapture();
		}, 5000);
		mic.start((firstFrame) => {
			if (this.state.phase !== "starting" || this.mic !== mic) return;
			clearTimeout(this.timer);
			if (this.state.preferences.muteProject) this.releaseMute = this.editor.playback.muteDuringRecording();
			// The script line on screen when recording starts, and when it stops, name the take.
			this.scriptFrom = scriptLineInView();
			this.scriptLine = useScriptPanel.getState().current;
			this.begin(mic, session, firstFrame);
		});
	}

	/** From here on the samples are the take: the project plays along, and what came before is trimmed. */
	private begin(mic: MicrophoneInput, session: Session, firstFrame: number): void {
		const { playback } = this.editor;
		const shouldPlay = playback.getCurrentTime() === session.startTime &&
			session.startTime < this.editor.timeline.getTotalDuration();
		const audible = shouldPlay && playback.getOutputVolume() > 0;
		const cueTime = mic.getTime();
		// The take is placed by this moment: the playhead cannot wait for the sound card.
		if (shouldPlay) playback.play({ restartAtEnd: false, waitForSound: false });
		this.trimFrames = Math.max(0, alignedStartFrame({
			playbackTime: cueTime, sampleRate: mic.sampleRate, inputLatency: mic.inputLatency,
			outputLatency: audible ? mic.outputLatency : 0,
		}) - firstFrame);
		this.update({ phase: "recording", startedAt: performance.now() });
		this.startKeeping(mic, session);
	}

	/** Once a second what was said goes to the browser's storage, so that a page that closes does not take it along. */
	private startKeeping(mic: MicrophoneInput, { scope, startTime }: Session): void {
		// Started over: what came before is dropped.
		void this.stopKeeping()?.remove();
		const take = this.unfinished.start({
			projectId: scope.projectId, sceneId: scope.sceneId, startTime,
			sampleRate: mic.sampleRate, trimFrames: this.trimFrames, scriptFrom: this.scriptFrom,
		});
		this.keeping = { mic, take, pieces: 0, timer: setInterval(this.keepMore, this.keepMs) };
		if (typeof window !== "undefined") window.addEventListener("pagehide", this.keepMore);
	}

	private keepMore = (): void => {
		const { keeping } = this;
		if (!keeping) return;
		const samples = keeping.mic.taken(keeping.pieces);
		keeping.pieces += samples.length;
		void keeping.take.add(samples);
	};

	/** Ends the writing, with what of `all` is not there yet. The take stays in storage. */
	private stopKeeping(all: readonly Int16Array<ArrayBuffer>[] = []): KeptTake | undefined {
		const { keeping } = this;
		if (!keeping) return undefined;
		clearInterval(keeping.timer);
		if (typeof window !== "undefined") window.removeEventListener("pagehide", this.keepMore);
		this.keeping = null;
		void keeping.take.add(all.slice(keeping.pieces));
		return keeping.take;
	}

	/** Offers the take that was being recorded when this project's page closed, once its media are read. */
	private lookForUnfinished = (): void => {
		const projectId = this.editor.project.getActiveOrNull()?.metadata.id ?? "";
		if (this.disposed || this.editor.renderOnly || this.lookedIn === projectId) return;
		if (!projectId) { this.lookedIn = ""; return; }
		// Once the recorder is free, `update` looks.
		if (this.state.phase !== "idle" || this.pending || !this.editor.media.isProjectMediaLoaded({ projectId })) return;
		this.lookedIn = projectId;
		void this.unfinished.find(projectId).then((found) => {
			if (!found) return;
			const { info, kept } = found;
			const scope = this.getScope();
			if (this.disposed || this.state.phase !== "idle" || this.pending || scope?.projectId !== projectId) {
				if (this.lookedIn === projectId) this.lookedIn = "";
				return kept.release();
			}
			// Its scene may be gone: then it goes in the one on screen.
			const sceneId = this.editor.scenes.getScenes().some(({ id }) => id === info.sceneId) ? info.sceneId : scope.sceneId;
			const session: Session = { scope: { ...scope, sceneId }, startTime: info.startTime, takes: [], anchors: [], sounds: new Map() };
			const pending = this.takeOf(session, trimPcmStart(found.chunks, info.trimFrames), info.sampleRate, takeNameWithLines(this.nextName(), info.scriptFrom, info.scriptFrom));
			if (!pending || pending.silent) return void kept.remove();
			this.pending = { ...pending, kept, found: true };
			this.update({ phase: "recovery", error: "recording.unfinishedTake" });
			if (found.partial) toast.warning(getBrowserTranslator()("recording.incompleteTake"), { duration: 10_000 });
		});
	};

	/** The samples as a take to save; null when there are none. */
	private takeOf(session: Session, chunks: Int16Array<ArrayBuffer>[], sampleRate: number, name: string): PendingTake | null {
		const frames = chunks.reduce((total, chunk) => total + chunk.length, 0);
		const duration = mediaTimeFromSeconds({ seconds: frames / sampleRate });
		if (duration <= 0) return null;
		return {
			session, duration, name, sound: takeSound(chunks, sampleRate),
			file: new File(wavParts(chunks, sampleRate), `${name}.wav`, { type: "audio/wav" }),
			silent: !chunks.some((chunk) => chunk.some((sample) => Math.abs(sample) > 2)),
		};
	}

	private async finished(mic: MicrophoneInput, session: Session, trimFrames: number) {
		const scriptTo = scriptLineInView();
		const closing = mic.stop();
		if (this.isCurrent(session.scope) && this.editor.playback.getIsPlaying()) this.editor.playback.pause();
		this.unmute();
		const { chunks: captured, complete } = await closing;
		const kept = this.stopKeeping(captured);
		const chunks = trimPcmStart(captured, trimFrames);
		this.disconnect();
		if (this.disposed) return;
		if (!complete) toast.warning(getBrowserTranslator()("recording.incompleteTake"), { duration: 10_000 });
		const name = takeNameWithLines(this.nextName(), this.scriptFrom, scriptTo);
		const pending = this.takeOf(session, chunks, mic.sampleRate, name);
		if (!pending) {
			void kept?.remove();
			toast.error(getBrowserTranslator()("recording.emptyTake"));
			this.leaveCapture();
			return;
		}
		this.scriptFrom = null;
		pending.kept = kept;
		this.pending = pending;
		if (pending.silent) {
			this.recover("recording.silentTake");
			return;
		}
		await this.saveTake(pending);
	}

	private async saveTake(pending: PendingTake): Promise<void> {
		try {
			const { session, file, name, duration } = pending;
			if (!this.isCurrent(session.scope)) return this.recover("recording.takeInMemory");
			if (!pending.asset || !this.editor.media.getAssets().some(({ id }) => id === pending.asset?.mediaId)) {
				// A retry waits for a write that is still running, so a slow upload is stored once.
				const saving = pending.saving ??= this.editor.media
					.importFile({ session: session.scope, file, name, ratchetFps: false })
					.then((asset) => {
						if (asset) pending.asset = { mediaId: asset.id, name: asset.name, duration };
					})
					.finally(() => { pending.saving = undefined; });
				// Storage that never answers must not hold the WAV or block leaving the project.
				let timer: ReturnType<typeof setTimeout> | undefined;
				const deadline = new Promise<void>((resolve) => {
					timer = setTimeout(resolve, this.saveTimeoutMs + file.size / 4096);
				});
				try {
					await Promise.race([saving, deadline]);
				} finally {
					clearTimeout(timer);
					void saving.catch(() => {});
				}
				if (!pending.asset) return this.recover("recording.saveFailed");
			}
			if (this.disposed) return;
			if (!this.isCurrent(session.scope)) return this.recover("recording.takeInMemory");
			this.insert(session, pending.asset);
			void pending.kept?.remove();
			// Its words come in the background when the server has a speech-to-text service.
			void requestTakeWords(this.editor, { projectId: session.scope.projectId, mediaId: pending.asset.mediaId, name: pending.asset.name });
			session.takes.push(pending.asset);
			session.sounds.set(pending.asset.mediaId, pending.sound);
			this.pending = null;
			this.captureScope = null;
			this.session = session;
			this.updateReview();
			this.editor.playback.revealPlayhead();
		} catch {
			this.recover("recording.saveFailed");
		}
	}

	private insert(session: Session, take: TakeAsset): void {
		if (this.editor.timeline.isPreviewActive() || isTimelineGestureActive()) {
			throw new Error("A timeline gesture is in progress");
		}
		const before = this.editor.scenes.getActiveScene().tracks;
		const scopeKey = JSON.stringify([session.scope.projectId, session.scope.sceneId]);
		if (!this.editor.media.getAssets().some(({ id }) => id === take.mediaId)) throw new Error("Take media unavailable");
		const placement = placeTake({
			tracks: before, take, startTime: session.startTime, candidates: session.anchors,
			preferredTrackId: this.preferredTracks.get(scopeKey),
		});
		if (!placement) throw new Error("Could not place take");
		const { trackId, element } = placement.anchor;
		this.editor.command.execute({ command: placeTakeCommand({
			before, after: placement.tracks,
			selectedElements: [{ trackId, elementId: element.id }],
		}) });
		// Discard replacement candidates from earlier spots that were edited by the user.
		session.anchors = [placement.anchor, ...session.anchors.filter((anchor) => anchor.element.id === element.id)];
		this.preferredTracks.set(scopeKey, trackId);
	}

	private updateReview(): void {
		if (!this.session) return;
		const activeTake = findUneditedTake(this.editor.scenes.getActiveScene().tracks, this.session.anchors)?.element.mediaId;
		this.update({
			phase: "review", takes: [...this.session.takes], activeTake,
			problem: this.session.sounds.get(activeTake ?? "")?.problem ?? null,
			pauses: this.planPauses(),
		});
	}

	private recover(message: "recording.saveFailed" | "recording.takeInMemory" | "recording.silentTake"): void {
		if (this.disposed) return;
		this.captureScope = null;
		this.update({ phase: "recovery", error: message });
		const t = getBrowserTranslator();
		toast.error(t(message), {
			id: recoveryToast, duration: Infinity, position: "top-right",
			action: { label: t("recording.saveWav"), onClick: this.saveWav },
		});
	}

	private nextName(): string {
		const t = getBrowserTranslator();
		const number = nextTakeNumber(this.editor.media.getAssets().map(({ name }) => name), [en["recording.assetName"], ID_NAMES["recording.assetName"]]);
		return t("recording.assetName", { number });
	}

	private microphoneLost = (): void => {
		const t = getBrowserTranslator();
		if (this.state.phase === "recording") {
			toast.warning(t("recording.disconnected"));
			void this.stop();
		} else if (this.state.phase === "setup") {
			this.disconnect();
			this.update({ ready: false, error: "recording.disconnectedSetup" });
		} else if (this.isCapturing()) {
			toast.error(t("recording.disconnectedSetup"));
			this.leaveCapture();
		}
	};

	private scopeChanged = (): void => {
		// A found take waits in storage for its own project.
		if (this.pending?.found && this.state.phase === "recovery" && this.editor.project.getActiveOrNull()?.metadata.id !== this.pending.session.scope.projectId) {
			this.pending.kept?.release();
			this.pending = null;
			this.lookedIn = "";
			this.leaveCapture();
		}
		this.lookForUnfinished();
		// Whether the take can go on the timeline depends on the scene that is open.
		if (this.state.phase === "recovery") this.update({});
		if (this.captureScope && !this.isCurrent(this.captureScope)) {
			this.closeSetup();
			void this.stop();
		}
		if (this.state.phase !== "review" || !this.session) return;
		if (!this.isCurrent(this.session.scope)) return this.done();
		const activeTake = findUneditedTake(this.editor.scenes.getActiveScene().tracks, this.session.anchors)?.element.mediaId;
		if (activeTake !== this.state.activeTake) this.updateReview();
	};

	private getScope(): Scope | null {
		const session = this.editor.media.startImport();
		const sceneId = this.editor.scenes.getActiveSceneOrNull()?.id;
		return session && sceneId ? { ...session, sceneId } : null;
	}

	private isCurrent(scope: Scope): boolean {
		return !scope.signal.aborted &&
			scope.signal === this.editor.project.getSessionSignal() &&
			scope.sceneId === this.editor.scenes.getActiveSceneOrNull()?.id &&
			this.editor.project.canImportMedia(scope.projectId);
	}

	private leaveCapture(): void {
		clearTimeout(this.timer);
		this.disconnect();
		this.unmute();
		this.captureScope = null;
		if (this.session?.takes.length && this.isCurrent(this.session.scope)) this.updateReview();
		else {
			this.session = null;
			this.update({ phase: "idle", ready: false, error: null, takes: [], activeTake: undefined, problem: null, pauses: null });
		}
	}

	private disconnect(): void {
		this.opening?.abort();
		this.opening = null;
		this.mic?.close();
		this.mic = null;
		this.levelListeners.forEach((fn) => fn(0));
	}

	private unmute(): void {
		this.releaseMute?.();
		this.releaseMute = undefined;
	}

	private beforeUnload = (event: BeforeUnloadEvent) => {
		event.preventDefault();
		(event as unknown as { returnValue: string }).returnValue = "";
	};

	private update(change: Partial<Snapshot>): void {
		this.state = { ...this.state, ...change };
		if (this.state.phase !== "starting" && this.state.phase !== "recording") {
			this.releaseActivity?.();
			this.releaseActivity = undefined;
		}
		const guard = !this.disposed && ["starting", "recording", "saving", "recovery"].includes(this.state.phase) &&
			!(this.state.phase === "recovery" && this.pending?.found);
		if (typeof window !== "undefined" && this.guardAttached !== guard) {
			this.guardAttached = guard;
			if (guard) window.addEventListener("beforeunload", this.beforeUnload);
			else window.removeEventListener("beforeunload", this.beforeUnload);
		}
		this.listeners.forEach((fn) => fn());
		if (change.phase === "idle") this.lookForUnfinished();
	}
}
