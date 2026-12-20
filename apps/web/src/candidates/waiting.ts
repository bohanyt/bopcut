import { useEffect, useSyncExternalStore } from "react";
import { onTabStreamMessage } from "@/agent/tab-stream";
import { useEditor } from "@/editor/use-editor";
import type { Candidates } from "./candidates";
import { waitingMoments } from "./moments";

/**
 * How many footage goals, and recordings with moments, still wait for the person, for the badge on the rail
 * place that holds the candidates. Read once as a project's panel opens, when the window is focused again (the
 * candidates list does that read itself while it is open) and when the server says there are new ones, never on a timer.
 */
let known: { projectId: string; goals: number; recordings: string[] } | null = null;
let listsOpen = 0;
const listeners = new Set<() => void>();

/**
 * Goals with a candidate still open and none picked since they were proposed (cards proposed again for a
 * goal wait again). A pick old enough to have left the decision log counts as none.
 */
export function waitingGoals({ goals, decisions }: Pick<Candidates, "goals" | "decisions">): number {
	return goals.filter((goal) =>
		goal.candidates.some((candidate) => !candidate.rejected)
		&& !decisions.some(({ goalId, action, at }) => goalId === goal.goalId && action === "pick" && at >= goal.proposedAt),
	).length;
}

/** What the candidates list read or saved: the badge follows it without a read of its own. */
export function noteCandidates(projectId: string, candidates: Candidates): void {
	const goals = waitingGoals(candidates);
	const recordings = (candidates.recordings ?? []).filter((recording) => waitingMoments(recording) > 0).map(({ mediaId }) => mediaId);
	if (known?.projectId === projectId && known.goals === goals && `${known.recordings}` === `${recordings}`) return;
	known = { projectId, goals, recordings };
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

/** Calls `listener` when the server says the agent proposed something in `projectId`. */
export const onCandidates = (projectId: string, listener: () => void): (() => void) =>
	onTabStreamMessage((project, event) => {
		if (event === "candidates" && project === projectId) listener();
	});

const subscribe = (listener: () => void) => {
	listeners.add(listener);
	return () => listeners.delete(listener);
};

/** Goals, and recordings still in Media, waiting for the person in `projectId`, as last read (0 until then). Reads nothing itself. */
export function useWaitingCount(projectId: string | null): number {
	const read = useSyncExternalStore(subscribe, () => (projectId && known?.projectId === projectId ? known : null), () => null);
	const recordings = useEditor((e) => read?.recordings.filter((id) => e.media.getAssets().some((asset) => asset.id === id)).length ?? 0);
	return (read?.goals ?? 0) + recordings;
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
		const stop = onCandidates(projectId, again);
		return () => {
			live = false;
			window.removeEventListener("focus", again);
			stop();
		};
	}, [projectId]);
	return useWaitingCount(projectId);
}

/** Tests: nothing read. */
export function resetWaitingCandidates(): void {
	known = null;
	listsOpen = 0;
}
