// The MCP tool create_project: an empty project, written straight to the storage, so no tab and no hidden browser is needed.
import { floatToFrameRate } from "@/fps/utils";
import { buildNewProject } from "@/project/create";
import { isProjectMode, PROJECT_MODES } from "@/project/types";
import { projectDir, withProjectLock } from "@/services/storage/server/files";
import { writeProject } from "@/services/storage/server/projects";
import type { SerializedProject } from "@/services/storage/types";
import { scenesToStored } from "@/sync/stored-scenes";
import { promises as fs } from "node:fs";

export const SHAPES = { tall: { width: 1080, height: 1920 }, wide: { width: 1920, height: 1080 }, square: { width: 1080, height: 1080 } } as const;
export type Shape = keyof typeof SHAPES;

export async function createProject({ name, shape, width, height, fps = 30, mode }: { name?: unknown; shape?: unknown; width?: unknown; height?: unknown; fps?: unknown; mode?: unknown }) {
	if (typeof name !== "string" || !name.trim() || name.length > 200) throw new Error("Pass a name for the project, up to 200 letters.");
	if (shape !== undefined && !(typeof shape === "string" && Object.hasOwn(SHAPES, shape))) throw new Error(`Pass shape as ${Object.keys(SHAPES).join(", ")}, or width and height.`);
	const side = (value: unknown) => typeof value === "number" && Number.isInteger(value) && value >= 16 && value <= 8192;
	const sized = width !== undefined || height !== undefined;
	if (sized && (shape !== undefined || !side(width) || !side(height))) throw new Error("Pass shape, or both width and height as whole pixels from 16 to 8192.");
	if (typeof fps !== "number" || !(fps >= 1 && fps <= 240)) throw new Error("Pass fps from 1 to 240.");
	if (mode !== undefined && !isProjectMode(mode)) throw new Error(`Pass mode as ${PROJECT_MODES.join(", ")}.`);
	const canvasSize = sized ? { width: width as number, height: height as number } : { ...SHAPES[(shape ?? "wide") as Shape] };
	const project = buildNewProject({ name: name.trim(), canvasSize, ...(mode !== undefined && { mode }) });
	const { id, createdAt, updatedAt, ...metadata } = project.metadata;
	const stored = {
		metadata: { id, ...metadata, createdAt: createdAt.toISOString(), updatedAt: updatedAt.toISOString() },
		scenes: scenesToStored(project.scenes), currentSceneId: project.currentSceneId,
		settings: { ...project.settings, fps: floatToFrameRate(fps) }, version: project.version,
	} as SerializedProject;
	await withProjectLock(id, async () => {
		await fs.mkdir(projectDir(id), { recursive: true });
		await writeProject(id, stored, null);
	});
	return { projectId: id, name: project.metadata.name, ...canvasSize, fps };
}
