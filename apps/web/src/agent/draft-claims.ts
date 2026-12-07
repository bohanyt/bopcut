// Which editor takes a draft. Tabs of one browser share the drafts they answered (answered.ts), but a
// hidden editor and the person's tab are separate browsers: without one place that hands each draft
// out once, both could apply the same draft, and one could report it not applied while the other
// changed its timeline. Kept in the server process; a restart forgets it, as it forgets the jobs.
const LIMIT = 64;

const store = globalThis as typeof globalThis & { __bopcutDraftClaims?: Map<string, string> };
const claims = (store.__bopcutDraftClaims ??= new Map<string, string>());

/** Gives the draft to this tab when no other tab has taken it; the tab that has it may ask again. */
export function claimDraftRev({ rev, tab }: { rev: string; tab: string }): boolean {
	const holder = claims.get(rev);
	if (holder !== undefined) return holder === tab;
	claims.set(rev, tab);
	for (const old of claims.keys()) {
		if (claims.size <= LIMIT) break;
		claims.delete(old);
	}
	return true;
}

/** Forgets every claim (tests). */
export function resetDraftClaims(): void {
	claims.clear();
}
