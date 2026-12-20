// Footage candidates (#13): for one moment of a project (a goal: a script beat, a highlight), the agent
// proposes a few clips or images it fetched, each with why it fits. The person picks one in the editor's
// Candidates tab, which places it at the goal's time, or rejects some; the agent reads both back to
// propose better ones. Shared by the editor and the server.

import { cleanRecordings, type RecordingMoments } from "./moments";

export type CandidateType = "video" | "image" | "audio";
/** A file under AGENT_FILES_ROOT and the range of it that plays (source seconds; none for an image). */
export type Candidate = {
	id: string; title: string; why?: string; path: string; type: CandidateType;
	start?: number; end?: number;
	/** Candidates of one moment that open at different points share it. */
	momentId?: string;
	rejected?: boolean;
};
/**
 * Where a pick goes: seconds on the Mix's timeline, how long it plays, the track by name, and the agent id of
 * a placeholder the first pick takes the place of (the `todo-A03` that `assemble` leaves for a line without footage).
 */
export type CandidateTarget = { start: number; duration?: number; track?: string; replaces?: string };
export type CandidateGoal = { goalId: string; label: string; target: CandidateTarget; proposedAt: string; candidates: Candidate[] };
export type CandidateAction = "pick" | "reject" | "restore";
/** What the person did, oldest first: the agent's evidence of what they like. A picked moment has the part that was added. */
export type CandidateDecision = { at: string; goalId: string; candidateId: string; action: CandidateAction; start?: number; end?: number };
/** `recordings`: the moments of recordings in Media (moments.ts). */
export type Candidates = { goals: CandidateGoal[]; decisions: CandidateDecision[]; recordings: RecordingMoments[] };

export const MAX_CANDIDATES = 6;
export const MAX_GOALS = 100;
export const MAX_DECISIONS = 500;
export const GOAL_ID = /^[\w-]{1,64}$/;
const AGENT_ID = /^[\w~.:-]{1,128}$/;
export const emptyCandidates = (): Candidates => ({ goals: [], decisions: [], recordings: [] });

/** The agent id of the clip a goal's pick placed: a later pick swaps that clip. */
export const goalSlot = (goalId: string) => `candidate-${goalId}`;

const TYPES: Record<string, CandidateType> = {
	mp4: "video", mov: "video", m4v: "video", webm: "video", mkv: "video", avi: "video",
	jpg: "image", jpeg: "image", png: "image", webp: "image", gif: "image", avif: "image",
	mp3: "audio", wav: "audio", m4a: "audio", aac: "audio", ogg: "audio", opus: "audio", flac: "audio",
};

/** A file's kind by its extension, or null for one the editor does not import. */
export function candidateType(file: string): CandidateType | null {
	return TYPES[file.split(".").pop()?.toLowerCase() ?? ""] ?? null;
}

/** How long a candidate plays: its range, or the goal's length (an image: the goal's length or 5 s). */
export function candidateSeconds(candidate: Pick<Candidate, "type" | "start" | "end">, target: CandidateTarget): number | null {
	if (target.duration !== undefined) return target.duration;
	if (candidate.end !== undefined) return candidate.end - (candidate.start ?? 0);
	return candidate.type === "image" ? 5 : null;
}

const finite = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value);
const text = (value: unknown, max: number) => (typeof value === "string" && value.trim() ? value.trim().slice(0, max) : undefined);

export type ProposalItem = Omit<Candidate, "id" | "rejected" | "type"> & { type?: CandidateType };
export type Proposal = { goalId: string; label: string; target: CandidateTarget; items: ProposalItem[] };

/** A proposal from outside (MCP, the CLI), checked; an error says what to fix. Files are checked on the server. */
export function parseProposal(value: unknown): Proposal | { error: string } {
	const raw = (value && typeof value === "object" ? value : {}) as Record<string, unknown>;
	const goalId = raw.goalId;
	if (typeof goalId !== "string" || !GOAL_ID.test(goalId)) return { error: "Pass goalId: 1 to 64 letters, digits, - or _ (the same id again replaces that goal's candidates)." };
	const label = text(raw.label, 200);
	if (!label) return { error: "Pass label: what the moment is, for the person." };
	const target = (raw.target && typeof raw.target === "object" ? raw.target : {}) as Record<string, unknown>;
	if (!finite(target.start) || target.start < 0) return { error: "Pass target.start: root timeline seconds where the pick goes." };
	if (target.duration !== undefined && !(finite(target.duration) && target.duration > 0)) return { error: "target.duration must be seconds above 0." };
	const track = text(target.track, 100);
	if (target.replaces !== undefined && (typeof target.replaces !== "string" || !AGENT_ID.test(target.replaces))) return { error: "target.replaces must be the agent id of a clip, such as todo-A03." };
	const items = raw.items;
	if (!Array.isArray(items) || items.length === 0 || items.length > MAX_CANDIDATES) return { error: `Pass items: 1 to ${MAX_CANDIDATES} candidates.` };
	const parsed: ProposalItem[] = [];
	for (const [index, value] of items.entries()) {
		const item = (value && typeof value === "object" ? value : {}) as Record<string, unknown>;
		const at = `items[${index}]`;
		const title = text(item.title, 200);
		if (!title) return { error: `${at}: pass a title.` };
		if (typeof item.path !== "string" || !item.path.trim()) return { error: `${at}: pass path, a file under AGENT_FILES_ROOT (a fetched section, a found image).` };
		const type = item.type === undefined ? candidateType(item.path) : item.type;
		if (type !== "video" && type !== "image" && type !== "audio") return { error: `${at}: pass type video, image or audio for ${item.path}.` };
		const { start, end } = item;
		if (start !== undefined && !(finite(start) && start >= 0)) return { error: `${at}: start must be source seconds from 0.` };
		if (end !== undefined && !(finite(end) && end > ((start as number | undefined) ?? 0))) return { error: `${at}: end must be source seconds after start.` };
		if (type === "image" && (start !== undefined || end !== undefined)) return { error: `${at}: an image has no start or end.` };
		if (type !== "image" && end === undefined && target.duration === undefined) return { error: `${at}: pass end, or target.duration, so the pick has a length.` };
		const why = text(item.why, 500), momentId = typeof item.momentId === "string" && GOAL_ID.test(item.momentId) ? item.momentId : undefined;
		parsed.push({
			title, path: item.path.trim(), type,
			...(why && { why }), ...(start !== undefined && { start: start as number }), ...(end !== undefined && { end: end as number }), ...(momentId && { momentId }),
		});
	}
	return { goalId, label, items: parsed, target: { start: target.start, ...(target.duration !== undefined && { duration: target.duration as number }), ...(track && { track }),
		...(typeof target.replaces === "string" && { replaces: target.replaces }) } };
}

/** A stored file, checked: malformed goals and candidates are left out. */
export function cleanCandidates(value: unknown): Candidates {
	const raw = (value && typeof value === "object" ? value : {}) as Partial<Candidates>;
	const goals = (Array.isArray(raw.goals) ? raw.goals : []).filter((goal): goal is CandidateGoal =>
		!!goal && typeof goal.goalId === "string" && GOAL_ID.test(goal.goalId) && typeof goal.label === "string" &&
		!!goal.target && finite(goal.target.start) && Array.isArray(goal.candidates))
		.map((goal) => ({ ...goal, candidates: goal.candidates.filter((candidate) => typeof candidate?.id === "string" && typeof candidate.path === "string" &&
			typeof candidate.title === "string" && ["video", "image", "audio"].includes(candidate.type)) }));
	const decisions = (Array.isArray(raw.decisions) ? raw.decisions : []).filter((decision): decision is CandidateDecision =>
		!!decision && typeof decision.at === "string" && typeof decision.goalId === "string" && typeof decision.candidateId === "string" && ["pick", "reject", "restore"].includes(decision.action));
	return { goals: goals.slice(-MAX_GOALS), decisions: decisions.slice(-MAX_DECISIONS), recordings: cleanRecordings(raw.recordings) };
}

/** Seconds as m:ss, with tenths when they are not whole (12.5 → 0:12.5). */
export function clock(seconds: number): string {
	const tenths = Math.round(seconds * 10);
	const whole = Math.floor(tenths / 10), minutes = Math.floor(whole / 60);
	return `${minutes}:${String(whole % 60).padStart(2, "0")}${tenths % 10 ? `.${tenths % 10}` : ""}`;
}
