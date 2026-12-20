// What the person pastes into their AI app to get moments proposed (#1725): which recording, what is used, kept and
// rejected already, and how to send them. Nothing is pushed to an AI app, so the answers so far ride along here.
import type { Moment } from "@/candidates/moments";
import { formatTime } from "@/retrieval/time";
import { USUAL_LENGTH } from "./selection";
import type { Span } from "./use-moments";

export const MAX_PROMPT = 1500;

const clip = (text: string, max: number) => (text.length > max ? `${text.slice(0, max - 1)}…` : text);
const span = (from: number, to: number) => `${formatTime(Math.floor(from))}-${formatTime(Math.ceil(to))}`;

export function momentsPrompt({ project, media, moments, used, language }: {
	project: { id: string; name: string }; media: { id: string; name: string; duration: number }; moments: readonly Moment[]; used: readonly Span[]; language: string;
}): string {
	const kept = moments.filter(({ by, state }) => by === "person" && !state);
	const rejected = moments.filter(({ state }) => state === "rejected").length;
	// The last ones, when not all fit.
	const build = (count: number) => {
		const some = (all: string[]) => (count ? `${all.slice(-count).join(", ")}${all.length > count ? ` and ${all.length - count} more` : ""}` : `${all.length} parts`);
		const before = [
			used.length && `Already on the timeline: ${some(used.map(({ from, to }) => span(from, to)))}.`,
			kept.length && `I kept: ${some(kept.map(({ start, end, title }) => `${span(start, end)} "${clip(title, 40)}"`))}.`,
			rejected && `I rejected ${rejected} (no need to propose them again).`,
		].filter(Boolean).join(" ");
		return [
			`Use the bopcut MCP server. Project "${clip(project.name, 100)}" (id ${project.id}), recording "${clip(media.name, 100)}" (media id ${media.id}, ${formatTime(Math.round(media.duration))}).`,
			...(before ? [before] : []),
			"Find up to 8 more moments. Use read_transcript with media and find, or from and to. Do not read the whole recording.",
			`Each ${USUAL_LENGTH.from} to ${USUAL_LENGTH.to} seconds: start where the situation is set up, end right after the payoff.`,
			`Send them with propose_candidates (media, items: start, end, title, why). Write title and why in ${language}.`,
		].join("\n");
	};
	for (const count of [12, 6, 3]) {
		const text = build(count);
		if (text.length <= MAX_PROMPT) return text;
	}
	return build(0);
}
