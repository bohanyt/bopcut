// Which editor takes a draft. Tabs of one browser share the drafts they answered (answered.ts), but a
// hidden editor and the person's tab are separate browsers: without one place that hands each draft
// out once, both could apply the same draft, and one could report it not applied while the other
// changed its timeline. Kept in the server process; a restart forgets it, as it forgets the jobs.
const LIMIT = 64;

const store = globalThis as typeof globalThis & { __bopcutDraftClaims?: Map<string, string>; __bopcutHiddenDrafts?: Map<string, string> };
const claims = (store.__bopcutDraftClaims ??= new Map<string, string>());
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
	if (hiddenFor !== undefined) hidden.set(rev, hiddenFor);
	for (const old of claims.keys()) {
		if (claims.size <= LIMIT) break;
		claims.delete(old);
	}
	return true;
}

/** Who took the draft: a tab's id, or undefined while nobody did. */
export const draftHolder = (rev: string): string | undefined => claims.get(rev);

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
	hidden.clear();
}
