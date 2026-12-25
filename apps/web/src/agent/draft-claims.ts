// Which editor takes a draft. Tabs of one browser share the drafts they answered (answered.ts), but a
// hidden editor and the person's tab are separate browsers: without one place that hands each draft
// out once, both could apply the same draft, and one could report it not applied while the other
// changed its timeline. Kept in the server process; a restart forgets it, as it forgets the jobs.
const LIMIT = 64;
/** The server among the editors that take drafts (see server-draft.ts). */
export const SERVER = "server";

const store = globalThis as typeof globalThis & { __bopcutDraftClaims?: Map<string, string>; __bopcutHiddenDrafts?: Map<string, string>; __bopcutDraftsTakenAt?: Map<string, number> };
const claims = (store.__bopcutDraftClaims ??= new Map<string, string>());
const takenAt = (store.__bopcutDraftsTakenAt ??= new Map<string, number>());
/** The drafts the hidden editor took and has not finished, with their project (see `handOverToTab`). */
const hidden = (store.__bopcutHiddenDrafts ??= new Map<string, string>());

/**
 * Gives the draft to this tab when no other tab has taken it; the tab that has it may ask again.
 * `hiddenFor`: the hidden editor asks, with the project it has open.
 */
export function claimDraftRev({ rev, tab, hiddenFor }: { rev: string; tab: string; hiddenFor?: string }): boolean {
	const holder = claims.get(rev);
	if (holder !== undefined) return holder === tab;
	claims.set(rev, tab);
	takenAt.set(rev, Date.now());
	if (hiddenFor !== undefined) hidden.set(rev, hiddenFor);
	for (const old of claims.keys()) {
		if (claims.size <= LIMIT) break;
		claims.delete(old);
		takenAt.delete(old);
	}
	return true;
}

/** Who took the draft: a tab's id, or undefined while nobody did. */
export const draftHolder = (rev: string): string | undefined => claims.get(rev);

/** How long ago the draft was taken by a tab of a person, in milliseconds; undefined when nobody took it, or the hidden editor or the server did. */
export function takenByTab(rev: string, now = Date.now()): number | undefined {
	const holder = claims.get(rev);
	return holder === undefined || holder === SERVER || hidden.has(rev) ? undefined : now - (takenAt.get(rev) ?? now);
}

/** Lets another editor take the draft after all: whoever took it could not apply it. */
export function releaseDraftClaim({ rev, tab }: { rev: string; tab: string }): void {
	if (claims.get(rev) === tab) claims.delete(rev);
}

/** The drafts of the project the hidden editor took, until `hiddenDraftDone`. */
export const hiddenDraftsOf = (projectId: string): string[] => [...hidden].filter(([, project]) => project === projectId).map(([rev]) => rev);

export const hiddenDraftDone = (rev: string): void => {
	hidden.delete(rev);
};

/** Forgets every claim (tests). */
export function resetDraftClaims(): void {
	claims.clear();
	takenAt.clear();
	hidden.clear();
}
