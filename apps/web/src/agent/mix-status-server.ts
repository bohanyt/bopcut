// The timeline of one Mix as get_status reads it. An editor syncs a snapshot of the scene the person has open, so a Mix
// (a 9:16 short beside the long video, say) is read from the saved project instead.
import { parseSourceWords } from "@/media/words";
import { mixCanvas } from "@/timeline/mixes";
import { snapshotNotes } from "./notes";
import { buildSceneSnapshot } from "./snapshot";
import { readReviewableProject, timelineOf } from "./transcript-view-server";

type LastSync = { syncedAt?: string; sceneId?: string; projectName?: string } | null;

/** A snapshot of the Mix. `basedOn` for a draft stays the last sync's, as the project has one history for all its scenes. */
export async function mixStatus(projectId: string, sceneId: string, last: LastSync, signal: AbortSignal): Promise<Record<string, any>> {
	const { project, root, scenes, media } = await readReviewableProject(projectId, signal);
	const scene = timelineOf(root, scenes, sceneId);
	const words = new Map(media.flatMap((asset) => {
		const parsed = parseSourceWords(asset.words);
		return parsed ? [[asset.id, parsed] as const] : [];
	}));
	const canvas = mixCanvas(scene, project.settings.canvasSize);
	const { tracks, compounds } = buildSceneSnapshot({
		scenes, rootSceneId: scene.id, mediaName: new Map(media.map((asset) => [asset.id, asset.name])), wordsOf: (id) => words.get(id),
	});
	return {
		projectId, projectName: last?.projectName ?? project.metadata?.name, sceneId: scene.id, sceneName: scene.name,
		syncedAt: last?.syncedAt ?? null, canvas, fps: project.settings.fps,
		notes: snapshotNotes(scene, scenes, canvas, []), tracks, compounds, selection: null,
	};
}
