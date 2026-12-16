import { create } from "zustand";
import type { SceneCamera } from "@/space3d/camera";

/** Looking around in the open 3D scene without changing its camera: kept for this tab only, and not seen in an export or by an agent. */
export const useFreeView = create<{
	view: { sceneId: string; camera: SceneCamera } | null;
	lookFrom: (view: { sceneId: string; camera: SceneCamera } | null) => void;
}>()((set) => ({ view: null, lookFrom: (view) => set({ view }) }));

/** Back to what the camera sees; false when the free view was off. */
export function endFreeView(): boolean {
	const { view, lookFrom } = useFreeView.getState();
	if (view) lookFrom(null);
	return view !== null;
}
