// "Replace media" on a clip and "Replace file" in the media bin: the person picks a new file, it is
// imported, and the clips show it instead (keeping their place, length, trim, keyframes and effects),
// as one Undo step with the import.
import { toast } from "sonner";
import { dismissToast } from "@/utils/toast";
import { AddMediaAssetCommand, BatchCommand, ReplaceClipMediaCommand } from "@/commands";
import type { EditorCore } from "@/core";
import { getBrowserTranslator } from "@/i18n/browser";
import { MODEL_ACCEPT, isModelFile } from "@/media/media-utils";
import { type ReplacementMedia, replaceMediaInScenes } from "@/timeline/replace-media";

/** Files the picker offers for clips of this kind (what replaceMediaMismatch accepts). */
export function replacementAccept(kind: "video" | "audio" | "image"): string {
	if (kind === "video") return "video/*,.m4v,.mkv,.ts,.m2ts,.mov";
	if (kind === "audio") return "audio/*,video/*,.flac,.m4v,.mkv,.mov";
	return `image/*,${MODEL_ACCEPT},.json,.lottie`;
}

/**
 * Asks for a file, then replaces `fromId` with it in `clips` (or in every clip showing it). With
 * `skipMismatched` (relink), clips the file cannot serve stay as they were instead of failing all.
 */
export function pickReplacementMedia({ editor, fromId, kind, clips, skipMismatched }: {
	editor: EditorCore; fromId: string; kind: "video" | "audio" | "image"; clips?: readonly string[]; skipMismatched?: boolean;
}): void {
	const input = document.createElement("input");
	input.type = "file";
	input.accept = replacementAccept(kind);
	input.addEventListener("change", () => {
		const file = input.files?.[0];
		if (file) void replaceMediaWithFile({ editor, fromId, clips, file, skipMismatched });
	}, { once: true });
	input.click();
}

/** Imports `file` and replaces `fromId` with it; says what changed, or why nothing did (and drops the import). */
export async function replaceMediaWithFile({ editor, fromId, clips, file, skipMismatched }: {
	editor: EditorCore; fromId: string; clips?: readonly string[]; file: File; skipMismatched?: boolean;
}): Promise<void> {
	const t = getBrowserTranslator();
	const session = editor.media.startImport();
	if (!session) return;
	const loading = toast.loading(t("media.replacing"));
	try {
		// A file already in Media is used from there: no second copy, and it stays in Media whatever happens.
		const existing = editor.media.reuseImportedFile({ session, file });
		const imported = existing ?? await editor.media.importFile({ session, file, ratchetFps: false });
		if (!imported || session.signal.aborted || !editor.media.getAssets().some(({ id }) => id === imported.id)) {
			dismissToast(loading);
			return;
		}
		const media: ReplacementMedia = { id: imported.id, type: isModelFile(file) ? "model" : imported.type, duration: imported.duration, hasAudio: imported.hasAudio };
		// A dry run first: a file of the wrong kind, or only locked clips, change nothing and leave no import behind.
		let reason: string | null = null;
		try {
			const { outcome } = replaceMediaInScenes({ scenes: editor.scenes.getScenes(), fromId, media, clips, skipMismatched });
			if (!outcome.replaced.length) reason = outcome.mismatch ?? (outcome.locked ? t("media.replaceLocked") : t("media.replaceNoClips"));
		} catch (error) {
			reason = error instanceof Error ? error.message : String(error);
		}
		if (reason) {
			if (!existing) editor.media.discardUnusedAsset({ projectId: session.projectId, id: imported.id });
			toast.error(t("media.replaceFailed", { reason }), { id: loading });
			return;
		}
		const replace = new ReplaceClipMediaCommand({ fromId, media, clips, skipMismatched });
		editor.command.execute({ command: existing ? replace : new BatchCommand([new AddMediaAssetCommand({ projectId: session.projectId, assetId: imported.id, ratchetFps: false }), replace]) });
		const { replaced, locked, mismatched } = replace.outcome;
		const shortened = replaced.filter(({ fit }) => fit === "shortened").length;
		const notes = [
			shortened ? t("media.replaceShortened", { count: shortened }) : "",
			locked ? t("media.replaceSkippedLocked", { count: locked }) : "",
			mismatched ? t("media.replaceSkippedKind", { count: mismatched }) : "",
		].filter(Boolean).join(" ");
		toast.success(t(replaced.length === 1 ? "media.replacedOne" : "media.replacedMany", { count: replaced.length }), { id: loading, ...(notes ? { description: notes } : {}) });
	} catch (error) {
		toast.error(t("media.replaceFailed", { reason: error instanceof Error ? error.message : String(error) }), { id: loading });
	}
}
