// Open in Blender on a 3D clip: the server starts Blender with a copy of the clip's model
// (agent/blender-server.ts). Each Save to bopcut there comes on the tab's stream: the GLB is imported and every
// clip of that model shows it, as one Undo step (as Replace media does). The model as it was opened stays in
// Media; a save that a later one replaced, and that no clip shows any more, leaves it.
import { toast } from "sonner";
import { create } from "zustand";
import type { BlenderSave } from "@/agent/blender-server";
import { onTabStreamMessage } from "@/agent/tab-stream";
import { mediaIdsInScenes } from "@/core/managers/media-manager";
import type { EditorCore } from "@/core";
import { getBrowserTranslator } from "@/i18n/browser";
import type { MediaAsset } from "@/media/types";
import { replaceMediaWithFile } from "@/media/replace-media-picker";
import { loadModelTools } from "@/model3d/graphics";
import { heldParts } from "@/model3d/hold";
import { movedParts } from "@/model3d/parts";
import { readScene, takeBlenderScene } from "./blender-scene";
import { safeFileName } from "./clip-tool";

const ROUTE = "/api/agent/blender";

/** Whether Blender can be opened on this computer: null until asked (once per page). */
export const useBlender = create<{ available: boolean | null }>(() => ({ available: null }));
let asking: Promise<void> | null = null;

/** Asks the server once whether it can open Blender here; the buttons show only then. */
export function loadBlender(fetchImpl: typeof fetch = fetch): Promise<void> {
	return asking ??= fetchImpl(ROUTE, { cache: "no-store" })
		.then((response) => (response.ok ? response.json() : null))
		.then((answer: { available?: unknown } | null) => useBlender.setState({ available: answer?.available === true }))
		.catch(() => useBlender.setState({ available: false }));
}

/** Per session: the media this tab made of its saves. The server hears of each, but the next save may be on its way already. */
const taken = new Map<string, string[]>();

/** For tests: as on a new page. */
export function resetBlender() {
	asking = null;
	taken.clear();
	useBlender.setState({ available: null });
}

const post = (fetchImpl: typeof fetch, action: string, body: unknown) =>
	fetchImpl(`${ROUTE}${action}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });

/** Opens a 3D clip's model in Blender on this computer. */
export async function openInBlender({ editor, mediaId, fetchImpl = fetch }: { editor: EditorCore; mediaId: string; fetchImpl?: typeof fetch }): Promise<void> {
	const t = getBrowserTranslator();
	const projectId = editor.project.getActiveOrNull()?.metadata.id;
	if (!projectId) return;
	try {
		const response = await post(fetchImpl, "", { projectId, mediaId });
		const answer = (await response.json().catch(() => null)) as { error?: string } | null;
		if (!response.ok) throw new Error(answer?.error ?? t("blender.noAnswer"));
		toast.success(t("blender.opened"), { description: t("blender.openedHint"), duration: 10_000 });
	} catch (error) {
		toast.error(t("blender.failed"), { description: error instanceof Error ? error.message : String(error), duration: 10_000 });
	}
}

function readSave(data: unknown): BlenderSave | null {
	const { session, save, mediaIds } = (data && typeof data === "object" ? data : {}) as Record<string, unknown>;
	if (typeof session !== "string" || typeof save !== "number" || !Array.isArray(mediaIds) || !mediaIds.length || !mediaIds.every((id) => typeof id === "string")) return null;
	return { session, save, mediaIds };
}

const partNamesOf = async (id: string, file: MediaAsset["file"]) => (await loadModelTools()).modelPartNames(id, file);

/** The parts the model's clips move or hold that the new model no longer has, by name. */
async function lostParts(editor: EditorCore, mediaId: string, partNames: typeof partNamesOf): Promise<string[]> {
	const asset = editor.media.getAssets().find(({ id }) => id === mediaId);
	const moved = new Set<string>();
	for (const { tracks } of editor.scenes.getScenes()) {
		for (const track of [tracks.main, ...tracks.overlay]) {
			for (const element of track.elements) if (element.type === "image" && element.mediaId === mediaId) for (const name of [...movedParts(element), ...heldParts(element.params).all]) moved.add(name);
		}
	}
	if (!asset?.file || !moved.size) return [];
	const names = new Set(await partNames(asset.id, asset.file));
	return [...moved].filter((name) => !names.has(name));
}

/** Brings one save from Blender into the project. */
export async function takeBlenderSave({ editor, save, fetchImpl = fetch, partNames = partNamesOf }: {
	editor: EditorCore; save: BlenderSave; fetchImpl?: typeof fetch; partNames?: typeof partNamesOf;
}): Promise<void> {
	const t = getBrowserTranslator();
	try {
		const response = await fetchImpl(`${ROUTE}/file?session=${save.session}&save=${save.save}`, { cache: "no-store" });
		if (!response.ok) throw new Error(t("blender.noAnswer"));
		const blob = await response.blob();
		// The newest of its versions that a clip shows: after an Undo that is an earlier one.
		const used = mediaIdsInScenes(editor.scenes.getScenes()), own = taken.get(save.session) ?? [];
		const fromId = own.findLast((id) => used.has(id)) ?? save.mediaIds.findLast((id) => used.has(id)) ?? save.mediaIds[save.mediaIds.length - 1];
		const opened = editor.media.getAssets().find(({ id }) => id === save.mediaIds[0]) ?? editor.media.getAssets().find(({ id }) => id === fromId);
		const name = safeFileName((opened?.name ?? "Model").replace(/\.\w{2,4}$/, ""));
		const mediaId = await replaceMediaWithFile({
			editor, fromId, file: new File([blob], `${name} (Blender).glb`, { type: "model/gltf-binary" }), dropReplaced: fromId !== save.mediaIds[0],
		});
		if (!mediaId) return;
		taken.set(save.session, [...own, mediaId]);
		// The clips show it already: without an answer, only a reloaded page would miss which media it is.
		await post(fetchImpl, "/replaced", { session: save.session, mediaId }).catch(() => {});
		const lost = await lostParts(editor, mediaId, partNames);
		if (lost.length) toast.warning(t("blender.lostParts", { parts: lost.join(", ") }), { duration: 10_000 });
	} catch (error) {
		toast.error(t("blender.saveFailed"), { description: error instanceof Error ? error.message : String(error), duration: 10_000 });
	}
}

/** Takes what comes from Blender for the open project, one after another: saves (of those that wait, a model's last) and scenes. Returns the stop. */
export function startBlenderSaves({ editor, projectId }: { editor: EditorCore; projectId: string }): () => void {
	let last = Promise.resolve();
	let stopped = false;
	const newest = new Map<string, BlenderSave>();
	const stop = onTabStreamMessage((id, event, data) => {
		if (event !== "blender" || id !== projectId) return;
		const save = readSave(data), scene = readScene(data);
		if (save) newest.set(save.session, save);
		last = last.then(async () => {
			if (stopped) return;
			if (scene) await takeBlenderScene({ editor, scene });
			if (save && newest.get(save.session) === save) await takeBlenderSave({ editor, save });
		});
	});
	return () => {
		stop();
		stopped = true;
	};
}
