// Beats a person can see and cut on (#1988): Show beats has the server find the beats of a clip's music, once per
// file, and keeps them with the media, so every clip that plays it marks them and edits snap to them; Cut on the
// beats lays the selected clips on them as one Undo step.
import { toast } from "sonner";
import { create } from "zustand";
import { TracksSnapshotCommand } from "@/commands/timeline/tracks-snapshot";
import type { EditorCore } from "@/core";
import { getBrowserTranslator } from "@/i18n/browser";
import { localizeErrorDetail } from "@/i18n/error-details";
import { type MediaBeats, parseMediaBeats } from "@/media/beats";
import { SERVER_AWAY } from "@/services/storage/disk-adapter";
import { storageService } from "@/services/storage/service";
import { type BeatStep, cutOnBeats } from "@/timeline/clip-beats";
import { recordHumanTrackEdit } from "@/timeline/human-fields";
import type { ElementRef } from "@/timeline/types";
import { generateUUID } from "@/utils/id";
import { dismissToast } from "@/utils/toast";

/** The files whose beats are being found. */
export const useFindingBeats = create<{ media: readonly string[] }>(() => ({ media: [] }));

async function requestBeats({ projectId, mediaId, signal, fetchImpl }: { projectId: string; mediaId: string; signal: AbortSignal; fetchImpl: typeof fetch }): Promise<MediaBeats> {
	const response = await fetchImpl("/api/agent/beats", { method: "POST", headers: { "Content-Type": "application/json" }, signal, body: JSON.stringify({ projectId, mediaId }) }).catch(() => {
		signal.throwIfAborted();
		throw new Error(SERVER_AWAY);
	});
	const answer = await response.json().catch(() => null) as { beats?: unknown; error?: string } | null;
	const beats = parseMediaBeats(answer?.beats);
	if (!response.ok || !beats) throw new Error(answer?.error ?? SERVER_AWAY);
	return beats;
}

/** Shows or hides the beats of a media file on its clips. They are found the first time. */
export async function showBeats({ editor, mediaId, show, fetchImpl = fetch }: { editor: EditorCore; mediaId: string; show: boolean; fetchImpl?: typeof fetch }): Promise<void> {
	const t = getBrowserTranslator();
	const projectId = editor.project.getActiveOrNull()?.metadata.id;
	const assetNow = () => editor.media.getAssets().find(({ id }) => id === mediaId);
	const asset = assetNow();
	if (!projectId || !asset || useFindingBeats.getState().media.includes(mediaId)) return;
	const keep = async ({ at, bar }: MediaBeats) => {
		const beats: MediaBeats = { at, bar, ...(!show && { hidden: true }) };
		editor.media.setMediaBeats({ id: mediaId, beats });
		// Only what is on screen: without room to keep them they are found again next time.
		await storageService.setMediaBeats({ projectId, id: mediaId, beats }).catch((error) => console.warn("Could not store the beats:", error));
	};
	if (asset.beats) {
		if (show && asset.beats.at.length === 0) toast.info(t("beats.none", { name: asset.name }));
		await keep(asset.beats);
		return;
	}
	if (!show) return;

	const session = editor.project.getSessionSignal();
	const cancel = new AbortController();
	const signal = AbortSignal.any([cancel.signal, session]);
	const id = toast.loading(t("beats.finding", { name: asset.name }), {
		duration: Number.POSITIVE_INFINITY, action: { label: t("common.cancel"), onClick: () => cancel.abort() },
	});
	useFindingBeats.setState(({ media }) => ({ media: [...media, mediaId] }));
	try {
		const beats = await requestBeats({ projectId, mediaId, signal, fetchImpl });
		signal.throwIfAborted();
		const now = assetNow();
		// Its other audio track may be the one that is heard by now: these are not its beats.
		if (!now || now.audioTrack !== asset.audioTrack) return void dismissToast(id);
		await keep(beats);
		if (beats.at.length === 0) toast.info(t("beats.none", { name: asset.name }), { id, duration: 8000, action: undefined });
		else toast.success(t("beats.found", { count: beats.at.length }), { id, duration: 8000, action: undefined, description: t("beats.foundHint") });
	} catch (error) {
		if (signal.aborted) dismissToast(id);
		else toast.error(t("beats.failed", { name: asset.name }), { id, duration: 10_000, action: undefined, description: localizeErrorDetail(error instanceof Error ? error.message : String(error), t) });
	} finally {
		useFindingBeats.setState(({ media }) => ({ media: media.filter((each) => each !== mediaId) }));
	}
}

/** Cuts the clips on the beats that are shown, each running for `every` of them. False when nothing changed. */
export function cutClipsOnBeats({ editor, clips, every }: { editor: EditorCore; clips: readonly ElementRef[]; every: BeatStep }): boolean {
	const scene = editor.scenes.getActiveSceneOrNull();
	const fps = editor.project.getActiveOrNull()?.settings.fps;
	if (!scene || !fps || clips.length === 0) return false;
	const t = getBrowserTranslator();
	const cut = cutOnBeats({
		tracks: scene.tracks, refs: clips, every, fps, media: editor.media.getAssets(), scenes: editor.scenes.getScenes(),
		ripples: editor.command.ripplesOn(clips[0].trackId), newId: generateUUID,
	});
	if (!cut) {
		toast.info(t("beats.cannotCut"));
		return false;
	}
	const after = recordHumanTrackEdit(scene.tracks, cut.tracks);
	editor.command.named("history.cutOnBeats", () => editor.command.execute({ command: new TracksSnapshotCommand({ before: scene.tracks, after, ripples: false }) }));
	if (cut.offBeat > 0) toast.info(t("beats.offBeat", { count: cut.offBeat }));
	return true;
}
