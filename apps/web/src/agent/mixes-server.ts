// list_mixes: the Mixes (user scenes) of a saved project, each with its frame and length, for an
// agent that edits or exports one of them by its sceneId (AGENT.md, *Mixes*).
import { syncSnapshot } from "@/sync/op-log-server";
import { calculateTotalDuration } from "@/timeline";
import { getUserScenes } from "@/timeline/compound";
import { mixCanvas, mixOf } from "@/timeline/mixes";
import { dimensionToAspectRatio } from "@/utils/geometry";
import { TICKS_PER_SECOND } from "@/wasm";
import { readReviewableProject } from "./transcript-view-server";

export async function listMixes(projectId: string, signal: AbortSignal) {
	const stored = await syncSnapshot(projectId);
	if (!stored) return null;
	// Settings and the open scene only: no media are read.
	const { project, activeSceneId } = await readReviewableProject(projectId, signal, { includeStaged: false, mediaIds: () => [] });
	const open = mixOf(stored.scenes, activeSceneId)?.id ?? null;
	return {
		projectId,
		mixes: getUserScenes({ scenes: stored.scenes }).map((scene) => {
			const canvas = mixCanvas(scene, project.settings.canvasSize);
			return {
				sceneId: scene.id, name: scene.name, main: scene.isMain,
				canvas: { width: canvas.width, height: canvas.height }, aspect: dimensionToAspectRatio(canvas),
				// false: the project's canvas (the main scene's), which changes with it.
				ownFrame: !scene.isMain && !!scene.canvasSize,
				seconds: Math.round(calculateTotalDuration({ tracks: scene.tracks }) / TICKS_PER_SECOND * 1000) / 1000,
				open: scene.id === open,
			};
		}),
	};
}
