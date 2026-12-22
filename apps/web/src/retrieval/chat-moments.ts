// Where the chat of a stream was busiest (#205): the moments viewers reacted to, found without watching. Pure.

/** `by` is a number for each writer, in the order they first wrote: names are not kept. */
export type ChatMessage = { at: number; text: string; by: number };
export type ChatMoment = {
	start: number; end: number;
	/** How many different people wrote, and how many times more than around that part of the stream. */
	people: number; times: number;
	/** What was written most, with how many wrote it, then a few other messages. */
	text: string;
};

/** Reactions to one thing come within about this long. */
const WINDOW = 20;
const STEP = 5;
/** What is usual is judged from this long before and after. */
const AROUND = 600;
/** Fewer people than this is not a reaction of the chat. */
const FEWEST = 5;
export const MOST_MOMENTS = 12;

/** The same reaction written differently: "WKWKWKWK" and "wkwk", "LETS GOOOO" and "lets goo!!". */
function sameAs(text: string): string {
	const plain = text.toLowerCase().replace(/[^\p{L}\p{N}\p{Extended_Pictographic}: ]+/gu, "").replace(/\s+/g, " ").trim();
	return (plain || text.trim()).replace(/(\p{L})\1{2,}/gu, "$1").replace(/(\p{L}{2,3}?)\1{2,}\p{L}?\b/gu, "$1$1");
}

/** The messages in a few words: the reactions most people wrote, then the longest of the others. */
function gist(messages: readonly ChatMessage[]): string {
	const said = new Map<string, { text: string; by: Set<number> }>();
	for (const { text, by } of messages) {
		const key = sameAs(text);
		const known = said.get(key);
		if (known) known.by.add(by);
		else said.set(key, { text, by: new Set([by]) });
	}
	const each = [...said.values()];
	const short = (text: string) => (text.length > 80 ? `${text.slice(0, 79).trimEnd()}…` : text);
	const common = each.filter(({ by }) => by.size > 2).sort((a, b) => b.by.size - a.by.size).slice(0, 3);
	const others = each.filter((entry) => !common.includes(entry) && entry.text.length <= 120)
		.sort((a, b) => b.by.size - a.by.size || b.text.length - a.text.length).slice(0, 5 - common.length);
	return [...common.map(({ text, by }) => `${short(text)} ×${by.size}`), ...others.map(({ text }) => short(text))].join(" · ");
}

/** The parts where clearly more people wrote than usual, the busiest `most` of them, in order of time. */
export function busyMoments(messages: readonly ChatMessage[], most = MOST_MOMENTS): ChatMoment[] {
	const sorted = [...messages].sort((a, b) => a.at - b.at);
	if (!sorted.length) return [];
	const steps = Math.floor(sorted[sorted.length - 1].at / STEP) + 1;
	/** Of the window from each step on: how many different people wrote. */
	const people = new Float64Array(steps);
	const writing = new Map<number, number>();
	let first = 0, next = 0;
	for (let step = 0; step < steps; step++) {
		const from = step * STEP;
		for (; next < sorted.length && sorted[next].at < from + WINDOW; next++) writing.set(sorted[next].by, (writing.get(sorted[next].by) ?? 0) + 1);
		for (; first < next && sorted[first].at < from; first++) {
			const left = writing.get(sorted[first].by)! - 1;
			if (left) writing.set(sorted[first].by, left);
			else writing.delete(sorted[first].by);
		}
		people[step] = writing.size;
	}
	const usualAt = (step: number) => {
		const around = people.slice(Math.max(0, step - AROUND / STEP), step + AROUND / STEP + 1).sort();
		return Math.max(2, around[around.length >> 1]);
	};
	const found: { step: number; people: number; usual: number; score: number }[] = [];
	for (let step = 0; step < steps; step++) {
		// Only the top of each peak: the windows beside it hold the same messages.
		if (people[step] < FEWEST || people[step] < (people[step - 1] ?? 0) || people[step] <= (people[step + 1] ?? 0)) continue;
		const usual = usualAt(step);
		// In a crowded chat a third more is a lot; in a quiet one it is two people by chance, which the score tells apart.
		const score = (people[step] - usual) / Math.sqrt(usual);
		if (score >= 2 && people[step] >= usual * 1.3) found.push({ step, people: people[step], usual, score });
	}
	const taken: typeof found = [];
	for (const peak of found.sort((a, b) => b.score - a.score)) {
		if (taken.length === most) break;
		if (taken.every(({ step }) => Math.abs(step - peak.step) * STEP > WINDOW * 2)) taken.push(peak);
	}
	return taken.sort((a, b) => a.step - b.step).map(({ step, people: count, usual }) => {
		const start = step * STEP, end = start + WINDOW;
		return { start, end, people: count, times: Math.round((count / usual) * 10) / 10, text: gist(sorted.filter(({ at }) => at >= start && at < end)) };
	});
}
