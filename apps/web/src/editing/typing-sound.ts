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
import { type TextTyping, textTyping, typingLaid, typingSeconds, typingStart } from "@/sounds/text-typing";
import { buildElementFromMedia } from "@/timeline/element-utils";
import type { ElementRef } from "@/timeline/types";
import { encodeWav16 } from "@/transcription/service-captions";
import { mediaTimeFromSeconds } from "@/wasm";
import { safeFileName } from "./clip-tool";

/** Whether a typing sound is being added: one at a time. */
export const useTypingSound = create<{ running: boolean }>(() => ({ running: false }));

/** The sound of some typing as a file. */
export const typingFile = ({ keys, from }: TextTyping, name: string): File =>
	new File([encodeWav16(typingSound(keys, from), TYPING_RATE)], `${safeFileName(name)}.wav`, { type: "audio/wav" });

/** What the sound of a text's typing is called: a sound of that name at the same moment is replaced. */
export const typingName = (text: string): string => `${text} · ${getBrowserTranslator()("typingSound.part")}`;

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
		const name = typingName(found.name);
		const { fps } = editor.project.getActive().settings;
		const sounds = textTyping({ element: found, canvasHeight: editor.project.getCanvasSize().height, fps });
		if (!sounds.length) {
			toast.info(t("typingSound.nothing"), { duration: 5000 });
			return;
		}
		const laid = typingLaid({ tracks: editor.scenes.getActiveScene().tracks, text: found, name, starts: sounds.map((typing) => typingStart(found, typing)) });
		const commands: Command[] = laid.length ? [new DeleteElementsCommand({ elements: laid.map(({ trackId, element }) => ({ trackId, elementId: element.id })) })] : [];
		for (const typing of sounds) {
			const startTime = typingStart(found, typing), duration = mediaTimeFromSeconds({ seconds: typingSeconds(typing) });
			const asset = await editor.media.importFile({
				session: { projectId, signal }, name,
				// Nobody speaks in it: captions leave it out (heard-sounds.ts), and nothing listens to it for words.
				words: [],
				file: typingFile(typing, name),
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
