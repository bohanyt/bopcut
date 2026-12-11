import { useEffect, useSyncExternalStore } from "react";
import type { Candidates } from "./candidates";

/**
 * How many footage goals still wait for a pick, for the badge on the rail place that holds the
 * candidates. Read once as a project's panel opens and when the window is focused again (the
 * candidates list does that read itself while it is open), never on a timer.
 */
let known: { projectId: string; count: number } | null = null;
let listsOpen = 0;
const listeners = new Set<() => void>();

/**
 * Goals with a candidate still open and none picked since they were proposed (cards proposed again for a
 * goal wait again). A pick old enough to have left the decision log counts as none.
 */
export function waitingGoals({ goals, decisions }: Candidates): number {
	return goals.filter((goal) =>
		goal.candidates.some((candidate) => !candidate.rejected)
		&& !decisions.some(({ goalId, action, at }) => goalId === goal.goalId && action === "pick" && at >= goal.proposedAt),
	).length;
}

/** What the candidates list read or saved: the badge follows it without a read of its own. */
export function noteCandidates(projectId: string, candidates: Candidates): void {
	const count = waitingGoals(candidates);
	if (known?.projectId === projectId && known.count === count) return;
	known = { projectId, count };
	for (const listener of listeners) listener();
}

/** While the candidates list is open it reads them on focus itself; the badge does not read too. */
export function candidatesListOpened(): () => void {
	listsOpen += 1;
	return () => {
		listsOpen -= 1;
	};
}

/** Reads the count; an answer that comes after `live` turned false (another project opened) is dropped. */
async function read(projectId: string, live: () => boolean): Promise<void> {
	const response = await fetch(`/api/agent/candidates?projectId=${encodeURIComponent(projectId)}`, { cache: "no-store" }).catch(() => null);
	if (!response?.ok || !live()) return;
	const candidates = await response.json().catch(() => null) as Candidates | null;
	if (live() && candidates && Array.isArray(candidates.goals) && Array.isArray(candidates.decisions)) noteCandidates(projectId, candidates);
}

const subscribe = (listener: () => void) => {
	listeners.add(listener);
	return () => listeners.delete(listener);
};

/** Goals waiting for a pick in `projectId`, as last read (0 until then). Reads nothing itself. */
export function useWaitingCount(projectId: string | null): number {
	const count = () => (projectId && known?.projectId === projectId ? known.count : 0);
	return useSyncExternalStore(subscribe, count, () => 0);
}

/** The same count, read as the caller mounts and on focus (one caller does this: the left rail). */
export function useWaitingCandidates(projectId: string | null): number {
	useEffect(() => {
		if (!projectId) return;
		let live = true;
		const isLive = () => live;
		if (listsOpen === 0) void read(projectId, isLive);
		const again = () => {
			if (listsOpen === 0) void read(projectId, isLive);
		};
		window.addEventListener("focus", again);
		return () => {
			live = false;
			window.removeEventListener("focus", again);
		};
	}, [projectId]);
	return useWaitingCount(projectId);
}

/** Tests: nothing read. */
export function resetWaitingCandidates(): void {
	known = null;
	listsOpen = 0;
}
