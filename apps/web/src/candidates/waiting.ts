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

/** Goals with a candidate still open and none picked yet. */
export function waitingGoals({ goals, decisions }: Candidates): number {
	const picked = new Set(decisions.filter(({ action }) => action === "pick").map(({ goalId }) => goalId));
	return goals.filter((goal) => !picked.has(goal.goalId) && goal.candidates.some((candidate) => !candidate.rejected)).length;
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

async function read(projectId: string): Promise<void> {
	const response = await fetch(`/api/agent/candidates?projectId=${encodeURIComponent(projectId)}`, { cache: "no-store" }).catch(() => null);
	if (!response?.ok) return;
	const candidates = await response.json().catch(() => null) as Candidates | null;
	if (candidates && Array.isArray(candidates.goals) && Array.isArray(candidates.decisions)) noteCandidates(projectId, candidates);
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
		if (listsOpen === 0) void read(projectId);
		const again = () => {
			if (listsOpen === 0) void read(projectId);
		};
		window.addEventListener("focus", again);
		return () => window.removeEventListener("focus", again);
	}, [projectId]);
	return useWaitingCount(projectId);
}

/** Tests: nothing read. */
export function resetWaitingCandidates(): void {
	known = null;
	listsOpen = 0;
}
