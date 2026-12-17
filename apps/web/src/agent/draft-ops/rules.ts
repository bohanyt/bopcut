// The rules op: the same movement for a list of clips, where `set` gives it to one. Each clip runs as a `set`, so
// a person's changes, locks and refusals work the same; if one clip cannot have it, none gets it.
import type { AgentMatch } from "../scene-graph";
import type { Touched } from "../draft";
import type { DraftContext, OpOf } from "./context";

const FIELDS = ["op", "match", "rules", "onConflict", "take", "force"];

/** A clip of the list: a match, or only its agentId or id. */
const matchOf = (given: AgentMatch | string): AgentMatch => (typeof given === "string" ? { agentId: given, id: given } : given);

export function rulesOp(ctx: DraftContext, op: OpOf<"rules">, result: any): void {
	const unknown = Object.keys(op).filter((key) => !FIELDS.includes(key));
	if (unknown.length > 0) throw new Error(`rules: unknown field${unknown.length > 1 ? "s" : ""} ${unknown.join(", ")}; rules takes match and rules`);
	if (!Array.isArray(op.match) || op.match.length === 0) throw new Error("rules needs match:[...], the clips by agentId or id; for one clip, rules of a set do the same");
	if (op.rules === undefined) throw new Error("rules needs rules:{path: rule}");
	const hits = op.match.map((given) => {
		try {
			return ctx.find(matchOf(given));
		} catch (error) {
			throw new Error(`rules: ${typeof given === "string" ? given : JSON.stringify(given)}: ${error instanceof Error ? error.message : String(error)}`);
		}
	});
	const refs = hits.map(({ sceneId, element }): Touched => ({ sceneId, elementId: element.id }));
	const twice = hits.find(({ element }, index) => hits.findIndex((hit) => hit.element.id === element.id) !== index);
	if (twice) throw new Error(`rules: ${twice.element.agentId ?? twice.element.name} is in match twice`);
	const kept = new Map<string, string[]>();
	for (const { sceneId, elementId } of refs) {
		const own: { kept?: string[] } = {};
		ctx.run({ op: "set", match: { id: elementId, sceneId }, rules: op.rules, ...(op.take !== undefined && { take: op.take }) }, own);
		if (own.kept) kept.set(elementId, own.kept);
	}
	ctx.addresses(result, "elements", refs);
	if (kept.size === 0) return;
	result.kept = [...new Set([...kept.values()].flat())].sort();
	// Which clips kept what the person made there.
	result.keptOn = hits.flatMap(({ element }) => (kept.has(element.id) ? [element.agentId ?? element.id] : []));
}
