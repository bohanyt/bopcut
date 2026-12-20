import type { ProjectMode, TCanvasSize } from "@/project/types";

/** What a new project's frame can start as: a fixed shape, or the size of its first clip. */
export const NEW_FRAMES = ["9:16", "16:9", "1:1", "match"] as const;
export type NewFrame = (typeof NEW_FRAMES)[number];

const SIZES: Record<NewFrame, TCanvasSize | null> = {
	"9:16": { width: 1080, height: 1920 },
	"16:9": { width: 1920, height: 1080 },
	"1:1": { width: 1080, height: 1080 },
	match: null,
};

/** The size a new project gets for this choice; null leaves it to the first clip. */
export const newFrameSize = (frame: NewFrame): TCanvasSize | null => SIZES[frame];

/** Short clips are mostly vertical, scripted videos mostly wide. Without a mode the first clip decides. */
const suggested = (mode: ProjectMode | null): NewFrame => (mode === "editing" ? "9:16" : mode ? "16:9" : "match");

const STORAGE_KEY = "bopcut-new-project-frames";

function remembered(): Partial<Record<ProjectMode, NewFrame>> {
	try {
		const stored: unknown = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "null");
		if (!stored || typeof stored !== "object") return {};
		return Object.fromEntries(Object.entries(stored).filter(([, frame]) => NEW_FRAMES.includes(frame)));
	} catch {
		// No storage here, or not readable: the suggestions.
		return {};
	}
}

/** The frame a new project of this mode starts with when none is picked: the last one picked for the mode in this browser. */
export const usualFrame = (mode: ProjectMode | null): NewFrame => (mode && remembered()[mode]) || suggested(mode);

export function rememberFrame(mode: ProjectMode, frame: NewFrame) {
	try {
		localStorage.setItem(STORAGE_KEY, JSON.stringify({ ...remembered(), [mode]: frame }));
	} catch {
		// Not kept: fine, it is only the last choice.
	}
}
