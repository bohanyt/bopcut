// The MCP `check` tool (#1981): the quick checks a draft's result has (after-draft-checks.ts), on any part of a saved
// timeline. No frame is drawn; the sound is decoded only where a short sound plays with others (covered-sounds.ts).
import { createCanvas } from "@napi-rs/canvas";
import { frameRateToFloat } from "@/fps/utils";
import { calculateTotalDuration } from "@/timeline";
import { mixCanvas } from "@/timeline/mixes";
import { TICKS_PER_SECOND } from "@/wasm";
import { actingLines } from "./acting/check-timeline";
import { checkLines } from "./after-draft-checks";
import type { ReviewMedia } from "./review-checks";
import { lostSoundLines, lostSounds } from "./covered-sounds";
import { clipsElsewhere, fileOf, readReviewableProject, timelineOf } from "./transcript-view-server";

/** Lines a check answers at most: more than after a draft, which looks at less. */
export const CHECK_LINES = 12;

export async function checkProject(projectId: string, { from, to, sceneId }: { from?: number; to?: number; sceneId?: string }, signal: AbortSignal) {
	for (const [key, value] of [["from", from], ["to", to]] as const) {
		if (value !== undefined && !(typeof value === "number" && value >= 0)) throw new Error(`Pass ${key} as seconds.`);
	}
	const { project, root, scenes, media, dir } = await readReviewableProject(projectId, signal);
	const scene = timelineOf(root, scenes, sceneId);
	const duration = calculateTotalDuration({ tracks: scene.tracks }) / TICKS_PER_SECOND;
	const start = Math.min(from ?? 0, duration), end = Math.min(to ?? duration, duration);
	if (to !== undefined && from !== undefined && to <= from) throw new Error("to must be after from.");
	const canvas = mixCanvas(scene, project.settings.canvasSize), measure = createCanvas(1, 1).getContext("2d") as unknown as CanvasRenderingContext2D;
	const checks = end > start ? checkLines({
		root: scene, scenes,
		// The stored type is the editor's media type.
		assets: media as ReviewMedia[],
		canvas, fps: frameRateToFloat(project.settings.fps), background: project.settings.background,
		measure,
		from: start, to: end, max: CHECK_LINES,
	}) : [];
	if (end > start) checks.push(...lostSoundLines(await lostSounds({
		root: scene, scenes, media: media as ReviewMedia[], from: start, to: end, signal,
		fileOf: async (id) => {
			const asset = media.find((each) => each.id === id), file = asset && await fileOf(dir, asset);
			return file ? { file, track: asset.audioTrack } : null;
		},
	})));
	if (end > start) checks.push(...await actingLines({ projectId, scene, scenes, canvas, from: start, to: end, measure, signal }));
	const elsewhere = clipsElsewhere(scene, scenes);
	return { sceneId: scene.id, from: start, to: end, checks, ...(elsewhere && { note: elsewhere }) };
}
