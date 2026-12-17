// When the person last had each project open in this browser, kept in this browser alone: what an agent did since then
// is shown as the project opens (agent/while-away.ts).
const KEY = "bopcut.last-visits";
/** Projects whose last visit is kept. */
const LIMIT = 200;

function visits(): [projectId: string, at: number][] {
	try {
		const stored: unknown = JSON.parse(localStorage.getItem(KEY) ?? "[]");
		return Array.isArray(stored) ? stored.filter((each): each is [string, number] => Array.isArray(each) && typeof each[0] === "string" && typeof each[1] === "number") : [];
	} catch {
		return [];
	}
}

/** The person has the project open now. */
export function rememberVisit(projectId: string): void {
	try {
		localStorage.setItem(KEY, JSON.stringify([...visits().filter(([id]) => id !== projectId), [projectId, Date.now()]].slice(-LIMIT)));
	} catch {
		// Storage full or off: what changed since is then not shown.
	}
}

/** When the person last had the project open (ms since the epoch); null when they never had in this browser. */
export const lastVisit = (projectId: string): number | null => visits().find(([id]) => id === projectId)?.[1] ?? null;
