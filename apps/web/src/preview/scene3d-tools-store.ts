import { create } from "zustand";

/** What the handles of the selected clip do in the open 3D scene. */
export type SceneTool = "move" | "turn" | "scale";

/** The handles shown in an open 3D scene: kept for this tab only. */
export const useSceneTools = create<{
	tool: SceneTool;
	/** The light or camera whose handles are at the point it shines or looks at, in place of at itself. */
	aiming: string | null;
	setTool: (tool: SceneTool) => void;
	aim: (elementId: string | null) => void;
}>()((set) => ({
	tool: "move",
	aiming: null,
	setTool: (tool) => set({ tool }),
	aim: (aiming) => set({ aiming }),
}));
