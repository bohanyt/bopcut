// `bun run agent candidates --project-id ID [--propose FILE|-]`: without --propose, the project's candidates
// and the person's choices; with it, the proposals in FILE (or stdin) shown in the editor's Candidates tab.
import { promises as fs } from "node:fs";
import { readProjectSummary } from "@/services/storage/server/projects";
import { proposeCandidates, readCandidates } from "./candidates-server";

async function readInput(file: string): Promise<string> {
	if (file !== "-") return fs.readFile(file, "utf8");
	const chunks: Buffer[] = [];
	for await (const chunk of process.stdin) chunks.push(typeof chunk === "string" ? Buffer.from(chunk) : chunk);
	return Buffer.concat(chunks).toString("utf8");
}

export async function candidatesCommand(input: { projectId: string; propose?: string }, workspace: string, filesRoot: string) {
	if (!await readProjectSummary(input.projectId).catch(() => null)) throw new Error("No such project.");
	if (input.propose === undefined) return readCandidates(workspace, input.projectId);
	let value: unknown;
	try {
		value = JSON.parse(await readInput(input.propose));
	} catch (error) {
		throw new Error(`Pass --propose a JSON file: one {goalId, label, target, items} or a list of them (${error instanceof Error ? error.message : String(error)}).`);
	}
	const proposals = Array.isArray(value) ? value : [value];
	if (proposals.length === 0) throw new Error("Pass at least one proposal.");
	const goals = [];
	// One after another: a bad proposal stops the rest, and says which.
	for (const [index, proposal] of proposals.entries()) {
		try {
			const goal = await proposeCandidates(workspace, filesRoot, input.projectId, proposal);
			goals.push({ goalId: goal.goalId, candidates: goal.candidates.map(({ id, title, rejected }) => ({ id, title, ...(rejected && { rejected }) })) });
		} catch (error) {
			const message = error instanceof Error ? error.message : String(error);
			throw new Error(proposals.length > 1 ? `Proposal ${index + 1}: ${message}${goals.length ? " (the ones before it are saved)" : ""}` : message);
		}
	}
	return { goals };
}
