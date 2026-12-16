// A scene sent from Blender (agent/blender-scene-server.ts): its objects are imported and put at the playhead as one
// 3D scene, each a clip there, seen by Blender's camera; a single object is a 3D clip. All in one Undo step.
import { toast } from "sonner";
import { CAMERA_SETTINGS, type CameraMove } from "@/agent/blender-camera";
import type { BlenderScene } from "@/agent/blender-scene-server";
import { buildGraphicParamPath } from "@/animation/graphic-param-channel";
import type { ElementAnimations, ScalarAnimationKey } from "@/animation/types";
import { AddMediaAssetCommand, BatchCommand } from "@/commands";
import { InsertElementCommand, PutIn3dSceneCommand } from "@/commands/timeline";
import type { EditorCore } from "@/core";
import { getBrowserTranslator } from "@/i18n/browser";
import { isClipMedia } from "@/media/media-utils";
import type { ClipMediaAsset } from "@/media/types";
import { CAMERA_3D_ID } from "@/space3d/camera";
import { unitsPerPixel } from "@/space3d/units";
import type { TScene } from "@/timeline";
import { toElementDurationTicks } from "@/timeline/creation";
import { buildElementFromMedia } from "@/timeline/element-utils";
import { next3dSceneName } from "@/timeline/scene3d";
import { generateUUID } from "@/utils/id";
import { dismissToast } from "@/utils/toast";
import { mediaTimeFromSeconds, roundMediaTime, TICKS_PER_SECOND } from "@/wasm";
import { safeFileName } from "./clip-tool";

/** A camera's movement as a clip's keyframes; `to` says where a setting is there, and how many of it make one. */
function keyframes(move: CameraMove, to: (key: string) => [path: string, times: number]): ElementAnimations {
	return Object.fromEntries(Object.entries(move).map(([key, keys]) => {
		const [path, times] = to(key);
		const ticks = keys.map(({ time }) => mediaTimeFromSeconds({ seconds: time }));
		return [path, { keys: keys.map(({ value, curve, cut }, i): ScalarAnimationKey => {
			// A third of the way to the key beside it, where a curve's handles are.
			const handle = (slope: number | undefined, to: number) => {
				if (slope === undefined) return undefined;
				const dt = roundMediaTime({ time: (ticks[to] - ticks[i]) / 3 });
				return { dt, dv: ((slope * dt) / TICKS_PER_SECOND) * times };
			};
			const [leftHandle, rightHandle] = [handle(keys[i - 1]?.curve?.arrives, i - 1), handle(curve?.leaves, i + 1)];
			return {
				id: generateUUID(), time: ticks[i], value: value * times, segmentToNext: cut ? "step" : curve ? "bezier" : "linear", tangentMode: "broken",
				...(leftHandle && { leftHandle }), ...(rightHandle && { rightHandle }),
			};
		}) }];
	}));
}

const PLACES: Readonly<Record<string, [string, number]>> = { cameraTargetX: ["transform.positionX", 1], cameraTargetY: ["transform.positionY", -1], cameraTargetZ: ["transform.positionZ", 1] };

/** The 3D scene with its camera moving so. */
const withMove = (move: CameraMove) => (scene: TScene, canvas: { height: number }): TScene => {
	const animations = keyframes(move, (key) => {
		const [path, way] = PLACES[key] ?? [buildGraphicParamPath({ paramKey: key }), 0];
		return [path, way ? way / unitsPerPixel(canvas.height) : 1];
	});
	const overlay = scene.tracks.overlay.map((track) => (track.type !== "graphic" ? track : { ...track, elements: track.elements.map((clip) => (clip.type === "graphic" && clip.definitionId === CAMERA_3D_ID ? { ...clip, animations } : clip)) }));
	return { ...scene, tracks: { ...scene.tracks, overlay } };
};

/** A scene event's data, or null when it is not one. */
export function readScene(data: unknown): BlenderScene | null {
	const { scene, objects, camera, move, seconds } = (data && typeof data === "object" ? data : {}) as Partial<BlenderScene>;
	if (typeof scene !== "string" || !Array.isArray(objects) || !objects.length || !camera) return null;
	return { scene, objects, camera, move: move ?? null, seconds: seconds ?? null };
}

/** Brings a scene from Blender into the project: every object, or nothing when one cannot be imported. */
export async function takeBlenderScene({ editor, scene: { scene, objects, camera, move, seconds }, fetchImpl = fetch }: {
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
		const params = { modelPlacement: "file", ...Object.fromEntries(CAMERA_SETTINGS.flatMap((key) => (Number.isFinite(camera[key]) ? [[key, camera[key]]] : []))) };
		const together = assets.length > 1;
		const clips = assets.map((asset, index) => {
			const element = buildElementFromMedia({
				mediaId: asset.id, mediaType: asset.type, name: objects[index], duration: toElementDurationTicks({ seconds: seconds ?? undefined }), startTime,
			});
			return new InsertElementCommand({
				element: { ...element, params: { ...element.params, ...params }, ...(move && !together && { animations: keyframes(move, (key) => [key, 1]) }) } as typeof element,
				placement: { mode: "newTrack" },
			});
		});
		const steps = assets.flatMap((asset, index) => [new AddMediaAssetCommand({ projectId, assetId: asset.id, ratchetFps: false }), clips[index]]);
		editor.command.execute({ command: new BatchCommand([...steps, ...(together ? [new PutIn3dSceneCommand({
			elements: () => clips.map((clip) => ({ trackId: clip.getTrackId() ?? "", elementId: clip.getElementId() })),
			name: next3dSceneName(editor.scenes.getScenes(), t("scene3d.title")), finish: move ? withMove(move) : undefined,
		})] : [])], undefined, "history.add") });
		toast.success(together ? t("blender.scenePlaced", { count: assets.length }) : t("blender.scenePlacedOne"), { id: loading });
	} catch (error) {
		for (const { id } of assets) editor.media.discardUnusedAsset({ projectId, id });
		toast.error(t("blender.sceneFailed"), { id: loading, description: error instanceof Error ? error.message : String(error), duration: 10_000 });
	} finally {
		// Its files are not needed any more; without an answer they go later, with old sessions.
		await fetchImpl("/api/agent/blender/taken", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ session: scene }) }).catch(() => {});
	}
}
