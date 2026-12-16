// 3D scenes as a person makes and fills them: each is one undo step, and says so when it changes nothing.
import { toast } from "sonner";
import { usePropertiesStore } from "@/components/editor/panels/properties/stores/properties-store";
import type { EditorCore } from "@/core";
import { getGraphicDefinition } from "@/graphics";
import { getBrowserTranslator } from "@/i18n/browser";
import { localizeErrorDetail } from "@/i18n/error-details";
import type { LightPreset } from "@/space3d/light-presets";
import { LIGHT_3D_ID } from "@/space3d/lights";
import { isSceneClip } from "@/space3d/scene-roles";
import type { ParamValues } from "@/params";
import type { CompoundElement, ElementRef } from "@/timeline";
import type { MediaTime } from "@/wasm";
import { getNestedTimeAtParentTime } from "@/timeline/compound-navigation";
import { lockedElementIds, lockedRefs } from "@/timeline/lock";
import { toastLockedClips } from "@/timeline/locked-toast";
import { canPutIn3dScene, newSceneClip, next3dSceneName, sceneClipsOf } from "./scene3d";

const sceneOf = (editor: EditorCore, sceneId: string) => editor.scenes.getScenes().find(({ id }) => id === sceneId);

/** Puts the clips in a 3D scene of their own; its panel opens, with its camera and lights. */
export function putClipsIn3dScene(editor: EditorCore, elements: ElementRef[]): void {
	if (elements.length === 0) return;
	const t = getBrowserTranslator();
	const open = editor.scenes.getActiveScene();
	const scenes = editor.scenes.getScenes();
	if (!canPutIn3dScene({ scenes, open, elements: editor.timeline.getElementsWithTracks({ elements }).map(({ element }) => element) })) {
		toast.info(t("scene3d.nothingToPut"));
		return;
	}
	const locked = lockedRefs(open.tracks, elements);
	if (locked.length) {
		toastLockedClips(locked.length);
		return;
	}
	try {
		editor.timeline.putIn3dScene({ elements, name: next3dSceneName(scenes, t("scene3d.title")) });
		usePropertiesStore.getState().openTab({ elementType: "compound", tabId: "compound" });
	} catch (error) {
		toast.error(error instanceof Error ? localizeErrorDetail(error.message, t) : t("scene3d.putFailed"));
	}
}

/** The compound clip a scene is changed through, when it is not the open scene. */
export type SceneHost = { trackId: string; element: CompoundElement };

/**
 * Adds a camera, a light or a ground to a 3D scene (see newSceneClip). In the open scene it is selected;
 * in one behind a compound clip a message leads to it, as nothing on the timeline shows it.
 */
export function addTo3dScene(editor: EditorCore, { sceneId, definitionId, host, as }: {
	sceneId: string; definitionId: string; host?: SceneHost;
	/** When and with which settings, in place of how one added by hand starts. */
	as?: { startTime: MediaTime; endTime?: MediaTime; params: ParamValues };
}): void {
	const scene = sceneOf(editor, sceneId);
	if (!scene) return;
	const t = getBrowserTranslator();
	const now = editor.playback.getCurrentTime();
	// The playhead off the clip: the first moment the clip shows.
	const playhead = host ? (getNestedTimeAtParentTime({ element: host.element, parentTime: now }) ?? host.element.trimStart) : now;
	const before = sceneClipsOf(scene, definitionId).length;
	const label = t(getGraphicDefinition({ definitionId }).nameKey);
	const { startTime, params } = as ?? newSceneClip(scene, definitionId, playhead);
	editor.timeline.addToScene3d({ sceneId, clip: { definitionId, name: before ? `${label} ${before + 1}` : label, params }, startTime, endTime: as?.endTime });
	if (!host) return;
	const [added] = sceneClipsOf(sceneOf(editor, sceneId) ?? scene, definitionId);
	toast.success(t("scene3d.added", { name: label }), {
		id: "scene3d-added",
		action: {
			label: t("common.open"),
			onClick: () => void editor.scenes.enterCompound({ trackId: host.trackId, elementId: host.element.id }).then(
				() => editor.selection.setSelectedElements({ elements: [{ trackId: added.trackId, elementId: added.elementId }] }),
				// The clip has gone since.
				() => undefined,
			),
		},
	});
}

/**
 * Makes the content of a compound clip a 3D scene, or lays it flat again. Its clips stay where they are seen
 * either way; a camera, lights or a ground that go with the space are named, as nothing in view shows it.
 */
export function set3dScene(editor: EditorCore, { sceneId, on }: { sceneId: string; on: boolean }): void {
	const scene = sceneOf(editor, sceneId);
	if (!scene) return;
	const locked = lockedElementIds(scene.tracks).size;
	if (locked) {
		toastLockedClips(locked);
		return;
	}
	const loses = !on && scene.tracks.overlay.some((track) => track.elements.some(isSceneClip));
	editor.timeline.setSceneSpace({ sceneId, space: on ? "3d" : undefined });
	if (loses) toast.info(getBrowserTranslator()("scene3d.flatAgain"), { id: "scene3d-flat" });
}

/** Gives a 3D scene the lights of a preset in place of its own, unless one of those is locked. */
export function setLightLook(editor: EditorCore, { sceneId, preset }: { sceneId: string; preset: LightPreset }): void {
	const scene = sceneOf(editor, sceneId);
	if (!scene) return;
	const locked = lockedRefs(scene.tracks, sceneClipsOf(scene, LIGHT_3D_ID));
	if (locked.length) {
		toastLockedClips(locked.length);
		return;
	}
	editor.timeline.setScene3dLights({ sceneId, preset });
	// A light that was selected is gone.
	const selected = editor.selection.getSelectedElements();
	const left = editor.timeline.getElementsWithTracks({ elements: selected }).map(({ track, element }) => ({ trackId: track.id, elementId: element.id }));
	if (left.length < selected.length) editor.selection.setSelectedElements({ elements: left });
}
