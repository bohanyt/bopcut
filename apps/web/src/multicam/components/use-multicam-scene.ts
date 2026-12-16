import { useCallback, useSyncExternalStore } from "react";
import { useEditor } from "@/editor/use-editor";
import type { TScene } from "@/timeline/types";
import { isMulticamScene } from "../angles";

/** The content of a multicam clip, again when it changes; undefined for any other scene. */
export function useMulticamScene(sceneId: string): TScene | undefined {
	const { scenes } = useEditor();
	const subscribe = useCallback((listener: () => void) => scenes.subscribe(listener), [scenes]);
	const getSnapshot = useCallback(() => {
		const scene = scenes.getScenes().find(({ id }) => id === sceneId);
		return isMulticamScene(scene) ? scene : undefined;
	}, [scenes, sceneId]);
	return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}
