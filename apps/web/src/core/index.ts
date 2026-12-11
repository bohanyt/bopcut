import { PlaybackManager } from "./managers/playback-manager";
import { TimelineManager } from "./managers/timeline-manager";
import { ScenesManager } from "./managers/scenes-manager";
import { ProjectManager } from "./managers/project-manager";
import { MediaManager } from "./managers/media-manager";
import { RendererManager } from "./managers/renderer-manager";
import { CommandManager } from "./managers/commands";
import { SaveManager } from "./managers/save-manager";
import { AudioManager } from "./managers/audio-manager";
import { SelectionManager } from "./managers/selection-manager";
import { ClipboardManager } from "./managers/clipboard-manager";
import { DiagnosticsManager } from "./managers/diagnostics-manager";
import { registerDefaultEffects } from "@/effects";
import { registerDefaultMasks } from "@/masks";
import { registerTranscriptionDiagnostics } from "@/transcription/diagnostics";
import { VoiceOver } from "@/recording/voice-over";
import { projectList } from "@/project/project-list";
import { pageKeepsRunningHidden } from "@/export/stall";

export class EditorCore {
	private static instance: EditorCore | null = null;
	public readonly timeline: TimelineManager;
	public readonly command: CommandManager;
	public readonly playback: PlaybackManager;
	public readonly scenes: ScenesManager;
	public readonly project: ProjectManager;
	public readonly media: MediaManager;
	public readonly renderer: RendererManager;
	public readonly save: SaveManager;
	public readonly audio: AudioManager;
	public readonly selection: SelectionManager;
	public readonly clipboard: ClipboardManager;
	public readonly diagnostics: DiagnosticsManager;
	public readonly voiceOver: VoiceOver;

	private constructor(public readonly renderOnly = false) {
		registerDefaultEffects();
		registerDefaultMasks();
		this.command = new CommandManager(this);
		this.timeline = new TimelineManager(this);
		this.playback = new PlaybackManager(this);
		this.scenes = new ScenesManager(this);
		this.project = new ProjectManager(this);
		this.media = new MediaManager(this);
		this.renderer = new RendererManager(this);
		this.save = new SaveManager({ editor: this });
		this.audio = new AudioManager(this);
		this.selection = new SelectionManager(this);
		this.clipboard = new ClipboardManager(this);
		this.diagnostics = new DiagnosticsManager(this);
		this.voiceOver = new VoiceOver(this);
		registerTranscriptionDiagnostics({ diagnostics: this.diagnostics });
		this.playback.bindTimelineScope();
		this.command.registerReactor(() => {
			const activeScene = this.scenes.getActiveSceneOrNull();
			if (!activeScene) {
				return;
			}

			const tracks = activeScene.tracks;
			const prunedTracks = {
				...tracks,
				overlay: tracks.overlay.filter((track) => track.elements.length > 0),
				audio: tracks.audio.filter((track) => track.elements.length > 0),
			};
			if (
				prunedTracks.overlay.length !== tracks.overlay.length ||
				prunedTracks.audio.length !== tracks.audio.length
			) {
				this.timeline.updateTracks(prunedTracks);
			}
		});
		this.command.registerReactor(() => {
			const activeScene = this.scenes.getActiveSceneOrNull();
			if (activeScene) this.selection.dropHiddenKeyframes({ tracks: activeScene.tracks });
		});
		if (!renderOnly) this.save.start();
	}

	static createRenderOnly(): EditorCore {
		if (EditorCore.instance) throw new Error("A render-only core needs its own page.");
		// The hidden render page runs with background throttling off (see launchBrowser).
		pageKeepsRunningHidden();
		return EditorCore.instance = new EditorCore(true);
	}

	/** True while `editor` is the page's editor, without making one. */
	static isCurrent(editor: EditorCore): boolean {
		return EditorCore.instance === editor;
	}

	static getInstance(): EditorCore {
		if (!EditorCore.instance) {
			EditorCore.instance = new EditorCore();
		}
		return EditorCore.instance;
	}

	static reset(): void {
		EditorCore.instance?.voiceOver.dispose();
		EditorCore.instance?.timeline.cancelPreviewGesture();
		EditorCore.instance?.audio.dispose();
		if (EditorCore.instance?.playback.getIsPlaying()) EditorCore.instance.playback.pause();
		// A pending (or retrying) save of the old instance must not fire after the reset.
		EditorCore.instance?.save.stop();
		EditorCore.instance = null;
		// The project list outlives an editor (the home page shows it without one); a reset starts it unread too.
		projectList.reset();
	}
}
