import type { DiagnosticsManager } from "@/core/managers/diagnostics-manager";
import type { EditorCore } from "@/core";
import type { MediaAsset } from "@/media/types";
import type { SceneTracks, TScene } from "@/timeline";
import { timelineHasAudio, timelineHasSoundSource } from "@/media/audio";

export const TRANSCRIPTION_DIAGNOSTICS_SCOPE = "transcription";
export const TRANSCRIPTION_NO_AUDIO = "transcription.no_audio";
/** The timeline has clips with sound, but none of it plays (muted, hidden, or a video's own sound off). */
export const TRANSCRIPTION_SOUND_OFF = "transcription.sound_off";

type Sound = "heard" | "off" | "none" | null;
/** The last answer: both notes ask on every editor change, and they share it while nothing they read changed. */
let last: { tracks: SceneTracks; mediaAssets: MediaAsset[]; scenes: TScene[]; sound: Sound } | null = null;

/** What the open timeline gives a transcript: sound, sound switched off, or none at all. */
function soundOf(editor: EditorCore): Sound {
	const scene = editor.scenes.getActiveSceneOrNull();
	if (!scene) return null;
	const timeline = { tracks: scene.tracks, mediaAssets: editor.media.getAssets(), scenes: editor.scenes.getScenes() };
	if (last && last.tracks === timeline.tracks && last.mediaAssets === timeline.mediaAssets && last.scenes === timeline.scenes) return last.sound;
	const sound = timelineHasAudio(timeline) ? "heard" : timelineHasSoundSource(timeline) ? "off" : "none";
	last = { ...timeline, sound };
	return sound;
}

export function registerTranscriptionDiagnostics({
	diagnostics,
}: {
	diagnostics: DiagnosticsManager;
}): void {
	diagnostics.register({
		id: TRANSCRIPTION_NO_AUDIO,
		scope: TRANSCRIPTION_DIAGNOSTICS_SCOPE,
		severity: "caution",
		message: "No audio detected. Add a clip with audio to the timeline first.",
		check: (editor) => soundOf(editor) === "none",
	});
	diagnostics.register({
		id: TRANSCRIPTION_SOUND_OFF,
		scope: TRANSCRIPTION_DIAGNOSTICS_SCOPE,
		severity: "caution",
		message: "Clips on the timeline have sound, but none of it plays.",
		check: (editor) => soundOf(editor) === "off",
	});
}
