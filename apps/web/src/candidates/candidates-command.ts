// `bun run agent candidates --project-id ID [--media NAME] [--propose FILE|-]`: without --propose, the project's
// candidates and the person's choices (with --media, the moments of that recording); with it, the proposals in
// FILE (or stdin) shown in the editor: files in the Candidates tab, moments of a recording in Find moments.
import { promises as fs } from "node:fs";
import { readProjectSummary } from "@/services/storage/server/projects";
import { proposeCandidates, readCandidates } from "./candidates-server";
import { listMoments, proposeMoments } from "./moments-server";

async function readInput(file: string): Promise<string> {
	if (file !== "-") return fs.readFile(file, "utf8");
	const chunks: Buffer[] = [];
	for await (const chunk of process.stdin) chunks.push(typeof chunk === "string" ? Buffer.from(chunk) : chunk);
	return Buffer.concat(chunks).toString("utf8");
}

export async function candidatesCommand(input: { projectId: string; media?: string; propose?: string }, workspace: string, filesRoot: string) {
	if (!await readProjectSummary(input.projectId).catch(() => null)) throw new Error("No such project.");
	const { signal } = new AbortController();
	if (input.propose === undefined) return input.media === undefined ? readCandidates(workspace, input.projectId) : listMoments(workspace, input.projectId, input.media, signal);
	let value: unknown;
	try {
		value = JSON.parse(await readInput(input.propose));
	} catch (error) {
		throw new Error(`Pass --propose a JSON file: one {goalId, label, target, items} or {media, items}, or a list of them (${error instanceof Error ? error.message : String(error)}).`);
	}
	const proposals = Array.isArray(value) ? value : [value];
	if (proposals.length === 0) throw new Error("Pass at least one proposal.");
	const goals = [], recordings = [];
	// One after another: a bad proposal stops the rest, and says which.
	for (const [index, proposal] of proposals.entries()) {
		try {
			// --media is for the moments in the file, not for the footage beside them.
			const media = proposal?.media ?? (proposal?.goalId === undefined ? input.media : undefined);
			if (media !== undefined) {
				const { media: id, moments } = await proposeMoments(workspace, input.projectId, { ...proposal, media }, signal);
				recordings.push({ media: id, moments: moments.map(({ id: moment, title, state }) => ({ id: moment, title, state })) });
				continue;
			}
			const goal = await proposeCandidates(workspace, filesRoot, input.projectId, proposal);
			goals.push({ goalId: goal.goalId, candidates: goal.candidates.map(({ id, title, rejected }) => ({ id, title, ...(rejected && { rejected }) })) });
		} catch (error) {
			const message = error instanceof Error ? error.message : String(error);
			throw new Error(proposals.length > 1 ? `Proposal ${index + 1}: ${message}${goals.length + recordings.length ? " (the ones before it are saved)" : ""}` : message);
		}
	}
	return { goals, ...(recordings.length > 0 && { recordings }) };
}
