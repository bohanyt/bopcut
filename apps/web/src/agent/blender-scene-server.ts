// A scene sent from Blender (blender/send_to_bopcut.py). The add-on first asks which project is being edited and
// where to put the objects, then writes one GLB per clip there and says they are ready; each is checked as an
// import is, and the project's tab puts them on the timeline (editing/blender-scene.ts).
import { promises as fs } from "node:fs";
import { readJson } from "@/services/storage/server/files";
import { projectFile } from "@/services/storage/server/projects";
import { cameraMove, type CameraMove } from "./blender-camera";
import { answer, readSession, saveFile, startSession, writeSession } from "./blender-sessions";
import { readMadeModel } from "./model-tool";
import { editedProject, tellOneTab } from "./wake-server";

/** The event a sent scene gives the project's tab: the objects' names, the last one on top, and the camera's params, with its keyframes when it moves. */
export type BlenderScene = { scene: string; objects: string[]; camera: Record<string, number>; move: CameraMove | null; seconds: number | null };

/** Each is a track and a model of its own in the 3D scene. */
const MOST_CLIPS = 100;
const NO_PROJECT = "Open a project in bopcut to edit it, then send again.";

/** The project a tab edits now, and the folder for a scene that goes there. */
export async function openScene(root: string): Promise<Response> {
	const projectId = editedProject();
	if (!projectId) return answer({ error: NO_PROJECT }, 409);
	const { id, token, folder } = await startSession(root);
	await writeSession(folder, { id, token, projectId, scene: true });
	const project = await readJson(projectFile(projectId)).catch(() => null);
	return answer({ session: id, token, folder, most: MOST_CLIPS, project: typeof project?.metadata?.name === "string" ? project.metadata.name : projectId });
}

/** The scene is in its folder: checks each model, then tells the project's tab. The errors are read in Blender. */
export async function takeScene(root: string, body: Record<string, unknown>): Promise<Response> {
	const found = await readSession(root, body.session);
	if (!found || !("scene" in found.session) || body.token !== found.session.token) return answer({ error: "bopcut did not ask for this scene. Send it again." }, 403);
	const { folder, session: { id, projectId } } = found;
	const { objects, camera, move, seconds } = body;
	if (!Array.isArray(objects) || !objects.length || objects.length > MOST_CLIPS || !objects.every((name) => typeof name === "string")) {
		return answer({ error: `Send 1 to ${MOST_CLIPS} objects.` }, 400);
	}
	for (const [index, name] of objects.entries()) {
		try {
			await readMadeModel(saveFile(folder, index + 1), "export");
		} catch (error) {
			return answer({ error: `${name}: ${error instanceof Error ? error.message : String(error)}` }, 400);
		}
	}
	const told = tellOneTab({ projectId, event: "blender", data: {
		scene: id, objects,
		camera: Object.fromEntries(Object.entries(camera && typeof camera === "object" ? camera : {}).filter(([, value]) => Number.isFinite(value))),
		move: cameraMove(move),
		seconds: typeof seconds === "number" && seconds > 0 && Number.isFinite(seconds) ? seconds : null,
	} satisfies BlenderScene });
	return told ? answer({ ok: true }) : answer({ error: NO_PROJECT }, 409);
}

/** The tab has read the scene: its folder goes, as the models are in the project now. */
export async function sceneTaken(root: string, body: Record<string, unknown>): Promise<Response> {
	const found = await readSession(root, body.session);
	if (!found || !("scene" in found.session)) return answer({ error: "Not found" }, 404);
	await fs.rm(found.folder, { recursive: true, force: true });
	return answer({ ok: true });
}
