import type { DiagnosticsManager } from "@/core/managers/diagnostics-manager";
import type { EditorCore } from "@/core";
import { timelineHasAudio, timelineHasSoundSource } from "@/media/audio";

export const TRANSCRIPTION_DIAGNOSTICS_SCOPE = "transcription";
export const TRANSCRIPTION_NO_AUDIO = "transcription.no_audio";
/** The timeline has clips with sound, but none of it plays (muted, hidden, or a video's own sound off). */
export const TRANSCRIPTION_SOUND_OFF = "transcription.sound_off";

/** What the open timeline gives a transcript: sound, sound switched off, or none at all. */
function soundOf(editor: EditorCore): "heard" | "off" | "none" | null {
	const scene = editor.scenes.getActiveSceneOrNull();
	if (!scene) return null;
	const timeline = { tracks: scene.tracks, mediaAssets: editor.media.getAssets(), scenes: editor.scenes.getScenes() };
	if (timelineHasAudio(timeline)) return "heard";
	return timelineHasSoundSource(timeline) ? "off" : "none";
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
		message: "The clips here have sound, but none of it plays: it is muted, on a hidden track, or a video's own sound is off (Recover audio turns it back on). Turn the sound on to transcribe.",
		check: (editor) => soundOf(editor) === "off",
	});
}
