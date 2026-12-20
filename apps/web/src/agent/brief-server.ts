// What an AI app reads first about a project (MCP `get_brief`): the project and its pipeline, what the
// person wants to make and its sources (the Brief, `briefs/<projectId>.json`), the script, open notes,
// the person's preferences, the edits they keep making to agent work (rule candidates from the edit
// log), and the next step for the pipeline. Read from files, so it works with the editor closed.
import { promises as fs } from "node:fs";
import path from "node:path";
import { readJson } from "@/services/storage/server/files";
import { projectDir, statFile } from "@/services/storage/server/files";
import { projectFile, readProjectSummary } from "@/services/storage/server/projects";
import type { SerializedProject } from "@/services/storage/types";
import { readProjectScript } from "./script-server";
import { readBrief } from "@/brief/brief-store-server";
import { readCandidates } from "@/candidates/candidates-server";
import { readRuleCandidates } from "./edit-rules-server";

const MAX_TEXT = 12_000;

const clip = (text: string) => (text.length > MAX_TEXT ? `${text.slice(0, MAX_TEXT)}
…` : text);

async function readText(file: string): Promise<string | null> {
	try {
		return clip(await fs.readFile(file, "utf8"));
	} catch {
		return null;
	}
}

const RULES_NEXT = " ruleCandidates are kinds of edit the person made to agent-made clips in three separate actions or more. They are not rules: weigh them as hints of taste, without narrowing what you try, and offer to write one into PREFERENCES.md as a rule (the rule, the evidence with counts and projects, and the date) only if the person agrees.";

const NEXT: Record<string, string> = {
	editing: "Editing: footage comes first. Bring in the sources (fetch only the sections you need from links), find the moments (footage-index for long recordings), then cut on the timeline with submit_draft or apply_ops, and tidy pauses and fillers. Once the cut is right, the op captions makes the captions from the words the clips have.",
	creating: "Creating: a script comes first. Write it from the goal and sources with set_script (coded lines like A01. Text; it shows in the editor's Script panel), show it to the person for an OK, then draft the visuals on the timeline, with one caption per script line over the time you plan for it (caption: {text}; words may be left out). The person records the narration in the Script panel; after the last line the editor offers to let the edit follow the recording, and replace-voice does the same for you (match: those captions, to: the takes, trim: true). Then words-per-caption (count: 3) makes the whole lines into short captions.",
	generating: "Generating is not available yet: tell the person, and help with the goal and the script.",
	none: "The project has no pipeline yet: ask the person what they want to make (Editing starts from footage, Creating from a script).",
};

export async function projectBrief({ workspace, projectId, env = process.env }: {
	workspace: string;
	projectId: string;
	env?: Record<string, string | undefined>;
}): Promise<Record<string, unknown> | null> {
	const summary = await readProjectSummary(projectId);
	if (!summary) return null;
	const mode = summary.metadata.mode ?? null;
	const project: SerializedProject | null = await readJson(projectFile(projectId)).catch(() => null);
	const openNotes = (project?.scenes ?? []).flatMap((scene) => scene.bookmarks ?? [])
		.filter((bookmark) => typeof bookmark === "object" && bookmark && "note" in bookmark && bookmark.note && !bookmark.resolved).length;
	const brief = await readBrief(workspace, projectId);
	const script = await readProjectScript(workspace, projectId);
	const preferences = [
		...(env.AGENT_PREFS ? [{ scope: "general", file: path.join(env.AGENT_PREFS, "PREFERENCES.md") }] : []),
		{ scope: "workspace", file: path.join(workspace, "PREFERENCES.md") },
	];
	const prefs = (await Promise.all(preferences.map(async ({ scope, file }) => ({ scope, text: await readText(file) }))))
		.filter((entry): entry is { scope: string; text: string } => entry.text !== null);
	const ruleCandidates = await readRuleCandidates({ workspace });
	const { recordings } = await readCandidates(workspace, projectId);
	// Of recordings that are still in the project.
	const kept = await Promise.all(recordings.map(async ({ mediaId, moments }) => {
		const count = moments.filter(({ by, state }) => by === "person" && !state).length;
		return count && await statFile(path.join(projectDir(projectId), "media", "_metadata", `${mediaId}.json`)).catch(() => null) ? count : 0;
	}));
	const keptMoments = kept.reduce((sum, count) => sum + count, 0);
	return {
		project: { id: projectId, name: summary.metadata.name, mode },
		goal: brief.goal ? clip(brief.goal) : null,
		sources: brief.sources,
		briefUpdatedAt: brief.updatedAt,
		script: script === null ? null : { text: clip(script) },
		openNotes,
		// Passages of recordings the person marked in Find moments and has not used yet: list_candidates with media reads them.
		...(keptMoments > 0 && { keptMoments }),
		preferences: prefs,
		ruleCandidates,
		next: (NEXT[mode ?? "none"] ?? NEXT.none) + (ruleCandidates.length ? RULES_NEXT : ""),
		...(!brief.goal && { ask: "The person has not written what they want to make yet: ask them, or suggest they write it in the editor's Brief tab." }),
	};
}
