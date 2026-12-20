// Footage candidates on disk: `AGENT_WORKSPACE/candidates/<projectId>.json`. Writes of one project run one
// after another (the agent's proposals and the editor's decisions come through different routes).
import { createHash } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import { fileInside } from "@/agent/inside";
import { tellProjectTabs } from "@/agent/wake-server";
import { atomicWrite, readJson } from "@/services/storage/server/files";
import {
	type Candidate, type CandidateAction, type CandidateGoal, type Candidates, cleanCandidates, emptyCandidates, GOAL_ID, MAX_DECISIONS, MAX_GOALS, parseProposal,
} from "./candidates";

export const candidatesFile = (workspace: string, projectId: string) => path.join(workspace, "candidates", `${projectId}.json`);

const queue: Map<string, Promise<unknown>> = ((globalThis as { __bopcutCandidateWrites?: Map<string, Promise<unknown>> }).__bopcutCandidateWrites ??= new Map());
function serialized<T>(file: string, work: () => Promise<T>): Promise<T> {
	const run = (queue.get(file) ?? Promise.resolve()).catch(() => {}).then(work);
	queue.set(file, run);
	return run.finally(() => {
		if (queue.get(file) === run) queue.delete(file);
	});
}

/** The same file and range is the same candidate, also when it is proposed again. */
const candidateId = (item: { path: string; start?: number; end?: number }) =>
	createHash("sha256").update(`${item.path}\n${item.start ?? ""}\n${item.end ?? ""}`).digest("hex").slice(0, 12);

export async function readCandidates(workspace: string, projectId: string): Promise<Candidates> {
	const raw = await readJson(candidatesFile(workspace, projectId)).catch(() => null);
	return raw ? cleanCandidates(raw) : emptyCandidates();
}

/**
 * What a write goes on from. Only a missing file is an empty one: one that cannot be read now fails the write, which would
 * lose what is in it, and a damaged one is kept beside the new one.
 */
async function storedCandidates(workspace: string, projectId: string): Promise<Candidates> {
	const file = candidatesFile(workspace, projectId);
	try {
		return cleanCandidates(await readJson(file) ?? emptyCandidates());
	} catch (error) {
		if (!(error instanceof SyntaxError)) throw error;
		await fs.copyFile(file, `${file}.damaged`);
		return emptyCandidates();
	}
}

/** Changes a project's stored candidates, after the writes before it. */
export function changeCandidates(workspace: string, projectId: string, change: (stored: Candidates) => Candidates): Promise<Candidates> {
	const file = candidatesFile(workspace, projectId);
	return serialized(file, async () => {
		const next = change(await storedCandidates(workspace, projectId));
		await atomicWrite(file, JSON.stringify(next, null, 1));
		return next;
	});
}

/**
 * The agent's candidates for a goal. Each file must be under AGENT_FILES_ROOT. The same goalId again
 * replaces that goal's candidates; one the person rejected stays rejected when it is proposed again.
 */
export function proposeCandidates(workspace: string, filesRoot: string, projectId: string, body: unknown): Promise<CandidateGoal> {
	const proposal = parseProposal(body);
	if ("error" in proposal) return Promise.reject(new Error(proposal.error));
	const file = candidatesFile(workspace, projectId);
	return serialized(file, async () => {
		for (const item of proposal.items) {
			if (!await fileInside(filesRoot, ...item.path.split("/")).catch(() => null)) throw new Error(`No file at ${item.path} under AGENT_FILES_ROOT.`);
		}
		const stored = await storedCandidates(workspace, projectId);
		const before = stored.goals.find((goal) => goal.goalId === proposal.goalId);
		const rejected = new Set(before?.candidates.filter((candidate) => candidate.rejected).map((candidate) => candidate.id));
		const seen = new Set<string>();
		const candidates: Candidate[] = [];
		for (const item of proposal.items) {
			const id = candidateId(item);
			// The same file and range twice is one card.
			if (seen.has(id)) continue;
			seen.add(id);
			candidates.push({ id, ...item, type: item.type!, ...(rejected.has(id) && { rejected: true }) });
		}
		const goal: CandidateGoal = { goalId: proposal.goalId, label: proposal.label, target: proposal.target, proposedAt: new Date().toISOString(), candidates };
		const goals = [...stored.goals.filter((each) => each.goalId !== goal.goalId), goal].slice(-MAX_GOALS);
		await atomicWrite(file, JSON.stringify({ ...stored, goals }, null, 1));
		tellProjectTabs(projectId, "candidates", {});
		return goal;
	});
}

/** The person's pick, rejection or restore of a candidate, kept in the decisions the agent reads. */
export function decideCandidate(workspace: string, projectId: string, body: unknown): Promise<Candidates> {
	const raw = (body && typeof body === "object" ? body : {}) as Record<string, unknown>;
	const { goalId, candidateId: id, action } = raw;
	if (typeof goalId !== "string" || !GOAL_ID.test(goalId) || typeof id !== "string" || !["pick", "reject", "restore"].includes(action as string)) {
		return Promise.reject(new Error("Pass goalId, candidateId and action: pick, reject or restore."));
	}
	const file = candidatesFile(workspace, projectId);
	return serialized(file, async () => {
		const stored = await storedCandidates(workspace, projectId);
		const goal = stored.goals.find((each) => each.goalId === goalId);
		if (!goal?.candidates.some((candidate) => candidate.id === id)) throw new Error("No such candidate (the agent may have proposed new ones).");
		const rejected = action === "reject" ? true : action === "restore" ? false : undefined;
		const goals = stored.goals.map((each) => each !== goal ? each : {
			...each,
			candidates: each.candidates.map((candidate) => {
				if (candidate.id !== id || rejected === undefined) return candidate;
				const { rejected: _was, ...rest } = candidate;
				return rejected ? { ...rest, rejected: true } : rest;
			}),
		});
		const decisions = [...stored.decisions, { at: new Date().toISOString(), goalId, candidateId: id, action: action as CandidateAction }].slice(-MAX_DECISIONS);
		const next = { ...stored, goals: goals.slice(-MAX_GOALS), decisions };
		await atomicWrite(file, JSON.stringify(next, null, 1));
		return next;
	});
}
