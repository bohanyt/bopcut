// A scene sent from Blender (agent/blender-scene-server.ts): each object is imported and put at the playhead on a
// track of its own, as the scene's camera sees it, all in one Undo step.
import { toast } from "sonner";
import type { BlenderScene } from "@/agent/blender-scene-server";
import { AddMediaAssetCommand, BatchCommand } from "@/commands";
import { InsertElementCommand } from "@/commands/timeline";
import type { EditorCore } from "@/core";
import { getBrowserTranslator } from "@/i18n/browser";
import { isClipMedia } from "@/media/media-utils";
import type { ClipMediaAsset } from "@/media/types";
import { toElementDurationTicks } from "@/timeline/creation";
import { buildElementFromMedia } from "@/timeline/element-utils";
import { dismissToast } from "@/utils/toast";
import { safeFileName } from "./clip-tool";

const CAMERA = ["cameraOrbit", "cameraElevation", "cameraRoll", "cameraTargetX", "cameraTargetY", "cameraTargetZ", "cameraDistance", "cameraFov"];

/** A scene event's data, or null when it is not one. */
export function readScene(data: unknown): BlenderScene | null {
	const { scene, objects, camera, seconds } = (data && typeof data === "object" ? data : {}) as Partial<BlenderScene>;
	if (typeof scene !== "string" || !Array.isArray(objects) || !objects.length || !camera) return null;
	return { scene, objects, camera, seconds: seconds ?? null };
}

/** Brings a scene from Blender into the project: every object, or nothing when one cannot be imported. */
export async function takeBlenderScene({ editor, scene: { scene, objects, camera, seconds }, fetchImpl = fetch }: {
	editor: EditorCore; scene: BlenderScene; fetchImpl?: typeof fetch;
}): Promise<void> {
	const t = getBrowserTranslator();
	const session = editor.media.startImport();
	if (!session) return;
	const { projectId, signal } = session;
	const loading = toast.loading(t("blender.sceneTaking"));
	const assets: ClipMediaAsset[] = [];
	try {
		for (const [index, name] of objects.entries()) {
			const response = await fetchImpl(`/api/agent/blender/file?session=${scene}&save=${index + 1}`, { cache: "no-store" });
			if (!response.ok) throw new Error(t("blender.noAnswer"));
			const file = new File([await response.blob()], `${safeFileName(name)}.glb`, { type: "model/gltf-binary" });
			let reason = "";
			const asset = await editor.media.importFile({ session, file, ratchetFps: false, quiet: true, onFailure: (text) => { reason = text; } });
			if (signal.aborted) return void dismissToast(loading);
			if (!asset || !isClipMedia(asset)) throw new Error(`${name}: ${reason}`);
			assets.push(asset);
		}
		const startTime = editor.playback.getCurrentTime();
		const params = { modelPlacement: "file", ...Object.fromEntries(CAMERA.flatMap((key) => (Number.isFinite(camera[key]) ? [[key, camera[key]]] : []))) };
		const steps = assets.flatMap((asset, index) => {
			const element = buildElementFromMedia({
				mediaId: asset.id, mediaType: asset.type, name: objects[index], duration: toElementDurationTicks({ seconds: seconds ?? undefined }), startTime,
			});
			return [
				new AddMediaAssetCommand({ projectId, assetId: asset.id, ratchetFps: false }),
				new InsertElementCommand({ element: { ...element, params: { ...element.params, ...params } } as typeof element, placement: { mode: "newTrack" } }),
			];
		});
		editor.command.execute({ command: new BatchCommand(steps) });
		toast.success(assets.length === 1 ? t("blender.scenePlacedOne") : t("blender.scenePlaced", { count: assets.length }), { id: loading });
	} catch (error) {
		for (const { id } of assets) editor.media.discardUnusedAsset({ projectId, id });
		toast.error(t("blender.sceneFailed"), { id: loading, description: error instanceof Error ? error.message : String(error), duration: 10_000 });
	} finally {
		// Its files are not needed any more; without an answer they go later, with old sessions.
		await fetchImpl("/api/agent/blender/taken", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ session: scene }) }).catch(() => {});
	}
}
