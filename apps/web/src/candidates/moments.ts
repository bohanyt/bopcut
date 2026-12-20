// Moments of a recording (#1725): passages the agent proposes, or the person keeps, in a recording that is in Media.
// They are stored with the footage candidates, beside the goals. Shared by the editor and the server; pure.

export type MomentState = "added" | "rejected";
/** `start` to `end` (seconds of the recording). No state: it waits for the person. */
export type Moment = { id: string; start: number; end: number; title: string; why?: string; by: "agent" | "person"; state?: MomentState };
export type RecordingMoments = { mediaId: string; proposedAt: string; moments: Moment[] };
export type MomentAction = "pick" | "reject" | "restore" | "keep" | "remove";

/** Moments of the agent that wait at once in a recording, and all that are stored for one. */
export const MAX_PROPOSED = 12;
export const MAX_MOMENTS = 200;
export const MEDIA_ID = /^[\w-]{1,128}$/;
const MAX_SECONDS = 3600;

/** The goal id a decision about a moment is logged under. */
export const momentsGoal = (mediaId: string) => `moments-${mediaId}`;

const finite = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value);
const text = (value: unknown, max: number) => (typeof value === "string" ? value.replace(/\s+/g, " ").trim().slice(0, max) : "");

/** The same passage with slightly other edges: at least 80% of the longer one is in both. */
export function isSamePassage(a: { start: number; end: number }, b: { start: number; end: number }): boolean {
	const both = Math.min(a.end, b.end) - Math.max(a.start, b.start);
	return both >= 0.8 * Math.max(a.end - a.start, b.end - b.start);
}

export type MomentItem = Pick<Moment, "start" | "end" | "title" | "why">;

/** A passage from outside, checked against the recording's length; an error says what to fix. */
export function parseMoment(value: unknown, duration: number): MomentItem | { error: string } {
	const raw = (value && typeof value === "object" ? value : {}) as Record<string, unknown>;
	const { start, end } = raw;
	if (!finite(start) || start < 0 || !finite(end) || end <= start) return { error: "pass start and end in seconds of the recording, with end after start." };
	if (end - start > MAX_SECONDS) return { error: "a moment is at most an hour." };
	if (start >= duration) return { error: `the recording ends at ${Math.round(duration * 100) / 100}s.` };
	const title = text(raw.title, 200), why = text(raw.why, 500);
	if (!title) return { error: "pass a title." };
	return { start, end: Math.min(end, duration), title, ...(why && { why }) };
}

export type Judged = MomentItem & { id?: string; state: "waiting" | "rejected" | "added" | "kept" | "repeated" };

/**
 * The recording's moments after the agent proposes `items`: they take the place of its moments that still wait.
 * What the person kept, added or rejected stays, and a passage that is one of those is not shown again.
 */
export function proposeInto(stored: readonly Moment[], items: readonly MomentItem[], idOf: (item: MomentItem) => string): { moments: Moment[]; answer: Judged[] } {
	const kept = stored.filter(({ by, state }) => by === "person" || state);
	const fresh: Moment[] = [];
	const answer = items.map((item): Judged => {
		const known = kept.find((moment) => isSamePassage(moment, item));
		if (known) return { ...item, id: known.id, state: known.state ?? "kept" };
		const twice = fresh.find((moment) => isSamePassage(moment, item));
		if (twice) return { ...item, id: twice.id, state: "repeated" };
		const moment: Moment = { id: idOf(item), ...item, by: "agent" };
		fresh.push(moment);
		return { ...item, id: moment.id, state: "waiting" };
	});
	return { moments: inOrder([...kept, ...fresh]), answer };
}

/** In the order of the recording. Over the cap the first rejected ones are forgotten; never what the person kept or added. */
function inOrder(moments: readonly Moment[]): Moment[] {
	let over = moments.length - MAX_MOMENTS;
	return [...moments].sort((a, b) => a.start - b.start).filter(({ state }) => state !== "rejected" || over-- <= 0);
}

/**
 * The moments with `item` kept by the person. It takes the place of the same passage with other edges, theirs or the
 * agent's, waiting or rejected; one that was added stays, as that is what is on the timeline.
 */
export function keepIn(moments: readonly Moment[], item: MomentItem, id: string): Moment[] {
	if (moments.some((each) => each.id === id && each.state === "added")) return [...moments];
	return inOrder([...moments.filter((each) => each.id !== id && (each.state === "added" || !isSamePassage(each, item))), { id, ...item, by: "person" }]);
}

/** The moments after the person's `action` on one of them; null when it is not there (any more). */
export function decideOn(moments: readonly Moment[], id: string, action: Exclude<MomentAction, "keep">): Moment[] | null {
	const moment = moments.find((each) => each.id === id);
	if (!moment) return null;
	// Only what the person kept goes for good; the agent's is remembered, so that it is not proposed again.
	if (action === "remove") return moment.by === "person" ? moments.filter((each) => each !== moment) : null;
	const { state: _was, ...rest } = moment;
	return moments.map((each) => (each !== moment ? each : action === "restore" ? rest : { ...rest, state: action === "pick" ? "added" : "rejected" }));
}

/** Stored recordings, checked: malformed ones and malformed moments are left out. */
export function cleanRecordings(value: unknown): RecordingMoments[] {
	if (!Array.isArray(value)) return [];
	return value.filter((each): each is RecordingMoments => !!each && typeof each.mediaId === "string" && MEDIA_ID.test(each.mediaId) && Array.isArray(each.moments)).map((each) => ({
		mediaId: each.mediaId, proposedAt: typeof each.proposedAt === "string" ? each.proposedAt : "",
		moments: each.moments.filter((moment) => !!moment && typeof moment.id === "string" && finite(moment.start) && finite(moment.end) && moment.end > moment.start &&
			typeof moment.title === "string" && (moment.by === "agent" || moment.by === "person") && (moment.state === undefined || moment.state === "added" || moment.state === "rejected")),
	}));
}

/** The agent's moments the person has not judged yet. */
export const waitingMoments = ({ moments }: { moments: readonly Moment[] }): number => moments.filter(({ by, state }) => by === "agent" && !state).length;
