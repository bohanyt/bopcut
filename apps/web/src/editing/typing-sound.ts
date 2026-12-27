// The typing sound (#1703): a click for each letter a typed text shows, as a sound clip of its own under the text.
import { create } from "zustand";
import { toast } from "sonner";
import { AddMediaAssetCommand, BatchCommand } from "@/commands";
import type { Command } from "@/commands/base-command";
import { DeleteElementsCommand, InsertElementCommand } from "@/commands/timeline";
import type { EditorCore } from "@/core";
import { getBrowserTranslator } from "@/i18n/browser";
import { localizeErrorDetail } from "@/i18n/error-details";
import { TYPING_RATE, typingSound } from "@/sounds/typing-sound";
import { typedCharacters } from "@/text/draw-styled";
import { getTextMeasurementContext, measureTextElement } from "@/text/measure-element";
import { typedKeys, typingParts } from "@/text/typing-times";
import { buildElementFromMedia } from "@/timeline/element-utils";
import type { ElementRef, TextElement } from "@/timeline/types";
import { encodeWav16 } from "@/transcription/service-captions";
import { addMediaTime, type MediaTime, mediaTimeFromSeconds } from "@/wasm";
import { safeFileName } from "./clip-tool";

/** Whether a typing sound is being added: one at a time. */
export const useTypingSound = create<{ running: boolean }>(() => ({ running: false }));

/** The sounds of a text's typing: each from a frame at or just before its first key, on the timeline. */
function soundsOf(editor: EditorCore, element: TextElement): { samples: Float32Array; startTime: MediaTime; duration: MediaTime }[] {
	const { canvasSize, fps } = editor.project.getActive().settings;
	const layout = measureTextElement({ element, canvasHeight: canvasSize.height, localTime: 0, ctx: getTextMeasurementContext() });
	const rate = fps.numerator / fps.denominator;
	return typingParts(typedKeys(element, typedCharacters(layout))).map((keys) => {
		const from = Math.floor(keys[0].at * rate + 1e-6) / rate;
		const samples = typingSound(keys, from);
		return {
			samples,
			startTime: addMediaTime({ a: element.startTime, b: mediaTimeFromSeconds({ seconds: from }) }),
			duration: mediaTimeFromSeconds({ seconds: samples.length / TYPING_RATE }),
		};
	});
}

/**
 * Lays the typing sound of a text under it, one Undo step. Pressed again after the text or its animation
 * changed, the sound it laid at the same moment makes way for the new one, which keeps its volume and other settings.
 */
export async function addTypingSound({ editor, clip }: { editor: EditorCore; clip: ElementRef }): Promise<void> {
	const t = getBrowserTranslator();
	const projectId = editor.project.getActiveOrNull()?.metadata.id;
	const sceneId = editor.scenes.getActiveSceneOrNull()?.id;
	const found = editor.timeline.getElementsWithTracks({ elements: [clip] })[0]?.element;
	if (!projectId || !sceneId || found?.type !== "text" || useTypingSound.getState().running) return;
	const signal = editor.project.getSessionSignal();
	useTypingSound.setState({ running: true });
	try {
		const name = `${found.name} · ${t("typingSound.part")}`;
		const sounds = soundsOf(editor, found);
		if (!sounds.length) {
			toast.info(t("typingSound.nothing"), { duration: 5000 });
			return;
		}
		const laid = editor.scenes.getActiveScene().tracks.audio.flatMap((track) => track.elements
			.filter((element) => element.name === name && !track.locked && !element.locked && sounds.some(({ startTime }) => startTime === element.startTime))
			.map((element) => ({ trackId: track.id, elementId: element.id, element })));
		const commands: Command[] = laid.length ? [new DeleteElementsCommand({ elements: laid.map(({ trackId, elementId }) => ({ trackId, elementId })) })] : [];
		for (const { samples, startTime, duration } of sounds) {
			const asset = await editor.media.importFile({
				session: { projectId, signal }, name,
				// Nobody speaks in it: captions leave it out (heard-sounds.ts), and nothing listens to it for words.
				words: [],
				file: new File([encodeWav16(samples, TYPING_RATE)], `${safeFileName(name)}.wav`, { type: "audio/wav" }),
			});
			signal.throwIfAborted();
			if (!asset) throw new Error(t("typingSound.failedImport"));
			const element = buildElementFromMedia({ mediaId: asset.id, mediaType: "audio", name, duration, startTime });
			const before = laid.find((sound) => sound.element.startTime === startTime)?.element.params;
			commands.push(
				new AddMediaAssetCommand({ projectId, assetId: asset.id }),
				new InsertElementCommand({
					element: { ...element, params: { ...element.params, ...before } },
					placement: { mode: "auto", trackType: "audio" },
				}),
			);
		}
		// Another timeline may have been opened meanwhile: its sound does not belong there.
		if (editor.scenes.getActiveSceneOrNull()?.id !== sceneId) return;
		editor.command.execute({ command: new BatchCommand(commands) });
		toast.success(t("typingSound.done"), { duration: 4000 });
	} catch (error) {
		if (signal.aborted) return;
		toast.error(t("typingSound.failed"), { duration: 8000, description: localizeErrorDetail(error instanceof Error ? error.message : String(error), t) });
	} finally {
		useTypingSound.setState({ running: false });
	}
}
