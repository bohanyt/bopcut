// Earlier versions of the open project, from the editor: keeping the project as it is now, and going back
// to a version as one Undo step. The copies themselves are the server's (services/storage/server/versions.ts).
import { dismissAppliedDraft } from "@/agent/applied-draft";
import { dismissWhileAway } from "@/agent/while-away";
import { AgentDraftCommand } from "@/agent/draft-command";
import { whenPreviewEnds, withoutEditLog } from "@/agent/bridge-core";
import { BatchCommand } from "@/commands";
import { createElementSelectionResult } from "@/commands/base-command";
import { UpdateProjectSettingsCommand } from "@/commands/project/update-project-settings";
import type { EditorCore } from "@/core";
import { usedMediaNames } from "@/core/managers/media-manager";
import type { TProjectSettings } from "@/project/types";
import { storageService } from "@/services/storage/service";
import type { ProjectVersion, VersionKind } from "@/services/storage/types";
import { scenesToStored } from "@/sync/stored-scenes";
import type { TScene } from "@/timeline";
import { getMainScene } from "@/timeline/scenes";

type Kept = { version: ProjectVersion; made: boolean };

/**
 * Keeps the open project as it is now. What is not on disk yet is saved first, so the copy is what the
 * person sees. Throws when it could not be saved or kept.
 */
export async function keepVersion({ editor, kind, label }: { editor: EditorCore; kind: VersionKind; label?: string }): Promise<Kept> {
	const projectId = editor.project.getActive().metadata.id;
	const unsaved = await editor.save.settleProject(projectId);
	if (unsaved) throw new Error(unsaved);
	return storageService.keepProjectVersion({ projectId, kind, label });
}

/** The settings that differ, as they are in the version; one it does not have goes back to unset. */
export function changedSettings(now: TProjectSettings, then: TProjectSettings): Partial<TProjectSettings> | null {
	const keys = [...new Set([...Object.keys(now), ...Object.keys(then)])] as (keyof TProjectSettings)[];
	const changed = keys.filter((key) => JSON.stringify(now[key]) !== JSON.stringify(then[key]));
	return changed.length ? Object.fromEntries(changed.map((key) => [key, then[key]])) : null;
}

/** The version's scenes, with the open project's own scene wherever the two are the same. */
export function scenesOfVersion(now: TScene[], then: TScene[]): TScene[] {
	const stored = (scene: TScene) => {
		// The time of the last change is not a change.
		const { updatedAt: _at, ...rest } = scenesToStored([scene])[0];
		return JSON.stringify(rest);
	};
	const current = new Map(now.map((scene) => [scene.id, scene]));
	return then.map((scene) => {
		const same = current.get(scene.id);
		return same && stored(same) === stored(scene) ? same : scene;
	});
}

export type RestoreResult = {
	/** False when the project already was as in the version: nothing changed. */
	changed: boolean;
	/** The version that holds the project as it was before this; null when nothing changed. */
	before: ProjectVersion | null;
	/** Media the version uses that could not be put back. */
	missing: { id: string; name: string }[];
	/** Null once the change is on disk, else why not (saving goes on in the background). */
	saveError: string | null;
};

/**
 * Puts the project's timelines and settings back as they are in a version, as one Undo step. The project as
 * it is now is kept as a version first; when that fails nothing changes. Media are not part of versions:
 * ones removed less than a day ago come back, others are listed missing.
 */
export async function restoreVersion({ editor, versionId, asAgent = false }: { editor: EditorCore; versionId: string; asAgent?: boolean }): Promise<RestoreResult> {
	const projectId = editor.project.getActive().metadata.id;
	const session = editor.project.getSession();
	const check = () => {
		if (editor.project.getSession() !== session) throw new Error("another project was opened; nothing was restored");
		if (editor.renderer.isExportRunning()) throw new Error("an export is running; restore the version once it is done");
	};
	check();
	const version = await storageService.loadProjectVersion({ projectId, versionId });
	const main = getMainScene({ scenes: version.scenes });
	if (!main) throw new Error("this version has no timeline");
	check();
	const differs = () => {
		const scenes = editor.scenes.getScenes();
		const after = scenesOfVersion(scenes, version.scenes);
		const settings = changedSettings(editor.project.getActive().settings, version.settings);
		return { before: scenes, after, settings, any: settings !== null || after.length !== scenes.length || after.some((scene) => !scenes.includes(scene)) };
	};
	if (!differs().any) return { changed: false, before: null, missing: [], saveError: null };
	const kept = await keepVersion({ editor, kind: "restore" });
	// Going back now would cancel a drag, so it waits for the release, as an agent's draft does.
	if (!(await whenPreviewEnds({ timeoutMs: 60_000 }))) throw new Error("the user kept dragging on the timeline; nothing was restored");
	check();

	// Read again after the waits: the person may have edited meanwhile (Undo brings that back too).
	const { before, after, settings } = differs();
	const openBefore = editor.scenes.getActiveSceneOrNull()?.id ?? null;
	const openAfter = openBefore && after.some(({ id }) => id === openBefore) ? openBefore : main.id;
	const command = new BatchCommand([
		new AgentDraftCommand({ before, after, selection: [], openBefore, openAfter, wrap: withoutEditLog }),
		...(settings ? [new UpdateProjectSettingsCommand(settings, undefined, false, true)] : []),
	], createElementSelectionResult([]).selection, "history.restoreVersion");
	const run = () => editor.command.execute({ command });
	if (asAgent) editor.command.asAgent(run);
	else run();
	editor.save.markDirty({ force: true });
	// The card of the last draft, or of those applied meanwhile, is about a timeline that is no longer there.
	dismissAppliedDraft();
	dismissWhileAway();

	const missing = await readVersionMedia({ editor, projectId, scenes: after });
	const saveError = editor.project.getSession() === session ? await editor.save.settleProject(projectId) : null;
	return { changed: true, before: kept.version, missing, saveError };
}

/** Reads the version's media that are not in the bin (the server put back what it still had); the ones still missing. */
async function readVersionMedia({ editor, projectId, scenes }: { editor: EditorCore; projectId: string; scenes: TScene[] }): Promise<{ id: string; name: string }[]> {
	const present = new Set(editor.media.getAssets().map(({ id }) => id));
	const absent = new Map([...usedMediaNames(scenes)].filter(([id]) => !present.has(id)));
	if (!absent.size) return [];
	const missing = await editor.media.retryMissingMedia({ projectId, failures: [...absent].map(([id, name]) => ({ id, name, error: "not in storage" })) });
	return missing.filter(({ id }) => absent.has(id)).map(({ id, name }) => ({ id, name }));
}
