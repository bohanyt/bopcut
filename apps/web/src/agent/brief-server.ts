// What an AI app reads first about a project (MCP `get_brief`): the project and its pipeline, what the
// person wants to make and its sources (the Brief, `briefs/<projectId>.json`), the script, open notes,
// the person's preferences, and the next step for the pipeline. Read from files, so it works with the
// editor closed.
import { promises as fs } from "node:fs";
import path from "node:path";
import { readJson } from "@/services/storage/server/files";
import { projectFile, readProjectSummary } from "@/services/storage/server/projects";
import type { SerializedProject } from "@/services/storage/types";
import { readProjectScript } from "./script-server";

export type BriefSource = { kind: "link" | "file" | "document" | "note"; value: string; note?: string; by?: "person" | "agent" };
export type StoredBrief = { goal?: string; sources?: BriefSource[]; updatedAt?: string };

const MAX_TEXT = 12_000;
export const briefFile = (workspace: string, projectId: string) => path.join(workspace, "briefs", `${projectId}.json`);

const clip = (text: string) => (text.length > MAX_TEXT ? `${text.slice(0, MAX_TEXT)}\n…` : text);

async function readText(file: string): Promise<string | null> {
	try {
		return clip(await fs.readFile(file, "utf8"));
	} catch {
		return null;
	}
}

/** The stored Brief, with only well-formed sources kept. */
export async function readBrief(workspace: string, projectId: string): Promise<StoredBrief | null> {
	const raw = await readJson(briefFile(workspace, projectId)).catch(() => null) as StoredBrief | null;
	if (!raw || typeof raw !== "object") return null;
	const kinds = new Set(["link", "file", "document", "note"]);
	return {
		...(typeof raw.goal === "string" && { goal: clip(raw.goal) }),
		sources: (Array.isArray(raw.sources) ? raw.sources : [])
			.filter((source) => source && kinds.has(source.kind) && typeof source.value === "string")
			.slice(0, 200),
		...(typeof raw.updatedAt === "string" && { updatedAt: raw.updatedAt }),
	};
}

const NEXT: Record<string, string> = {
	editing: "Editing: footage comes first. Bring in the sources (fetch only the sections you need from links), find the moments (footage-index for long recordings), then cut on the timeline with submit_draft or apply_ops, and tidy pauses and fillers.",
	creating: "Creating: a script comes first. Write it from the goal and sources in scripts/<projectId>.md (coded lines like A01. Text), show it to the person for an OK, then draft the visuals on the timeline. The person records the narration in the editor's Script panel.",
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
	return {
		project: { id: projectId, name: summary.metadata.name, mode },
		goal: brief?.goal ?? null,
		sources: brief?.sources ?? [],
		briefUpdatedAt: brief?.updatedAt ?? null,
		script: script === null ? null : { text: clip(script) },
		openNotes,
		preferences: prefs,
		next: NEXT[mode ?? "none"] ?? NEXT.none,
		...(!brief?.goal && { ask: "The person has not written what they want to make yet: ask them, or suggest they write it in the editor's Brief tab." }),
	};
}
