// Agent changes: answers `changes-request.json` (what changed since a snapshot, or for a draft).
import { changesResult, keepAnswerState } from "./changes";
import { markAnswered, wasAnswered } from "./answered";
import { EditorCore } from "@/core";
import { renderTabHeaders } from "./render-transport";
import { agentRootScene, mediaNames, stateMeta, timelineBusy } from "./bridge-core";

/**
 * Answers `changes-request.json` (what changed since a snapshot, or for a draft) into
 * `changes-result.json`, once per rev and project. Exported for tests.
 */
let changesBusy = false;
export async function pollChanges() {
	const editor = EditorCore.getInstance();
	const project = editor.project.getActiveOrNull();
	const root = agentRootScene();
	if (!project || !root || changesBusy) return;
	changesBusy = true;
	try {
		let request: { rev?: unknown; since?: unknown; draft?: unknown } | null = null;
		try {
			request = await (await fetch("/api/agent/changes-request", { cache: "no-store", headers: renderTabHeaders(project.metadata.id) })).json();
		} catch {
			return;
		}
		if (editor.project.getIsLoading() || timelineBusy() || !request || typeof request.rev !== "string" || !/^[a-zA-Z0-9_-]{1,100}$/.test(request.rev)) return;
		const key = `agent-changes-${project.metadata.id}`;
		if (wasAnswered(key, request.rev)) return;
		// The project read before the request may have been replaced meanwhile: answer for the open one.
		const open = editor.project.getActiveOrNull();
		const openRoot = agentRootScene();
		if (!open || open.metadata.id !== project.metadata.id || !openRoot) return;
		const now = { ...stateMeta(openRoot.id), scenes: editor.scenes.getScenes() };
		const result = changesResult({ ...request, rev: request.rev }, { now, mediaName: mediaNames() });
		if (!result) return; // for another project: left for it
		const post = (body: unknown) => fetch("/api/agent/changes-result", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
		let response = await post(result);
		// Stored: its state becomes a snapshot to chain from.
		if (response.ok && "syncedAt" in result && !("error" in result)) keepAnswerState(now, result.syncedAt);
		// Not stored (too large): answered with the reason instead of being worked out again every poll.
		if (!response.ok) response = await post({ rev: request.rev, projectId: open.metadata.id, error: `the answer could not be stored (${response.status}); ask with a newer since` });
		if (response.ok) markAnswered(key, request.rev);
	} catch (error) {
		console.error("Agent changes failed:", error);
	} finally {
		changesBusy = false;
	}
}

export function isChangesBusy(): boolean {
	return changesBusy;
}
