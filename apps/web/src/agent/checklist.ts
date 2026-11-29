// A checklist before recording: for each line of a script, whether its voice is recorded and whether
// the visual it needs is at hand, what is missing and who or what supplies it. Confirmed items stay
// confirmed while their line is unchanged; a line that changed after it was confirmed is flagged for
// review until it is confirmed again (pure helpers; scripts/checklist.ts reads the files and writes the checklist).
import type { ScriptLine } from "./script-lines";

/** An `agent assemble` plan entry, with what a checklist adds: where a missing visual comes from and whether it is optional. */
export type PlanVisual = {
	kind?: string; asset?: { path?: string; type?: string } | string; mediaId?: string; note?: string;
	/** Who or what supplies it when it is missing: "record gameplay", "retrieve from the trailer", "make a graphic". */
	source?: string;
	/** Nice to have: the line works without it. */
	optional?: boolean;
	/** Other visuals that would also do, shown as optional. */
	alternatives?: PlanVisual[];
};
export type Plan = Record<string, { visual?: PlanVisual; voice?: { path?: string; start?: number; end?: number } }>;

export type VisualCheck = { status: "have" | "missing" | "optional" | "none"; kind?: string; what?: string; source?: string };
export type ChecklistItem = {
	code: string; text: string; hash: string;
	voice: { recorded: boolean; by?: string };
	visual: VisualCheck;
	alternatives: VisualCheck[];
	confirmed: boolean;
	/** The line changed after it was confirmed. */
	review: boolean;
};
export type ChecklistState = { version: 1; items: Record<string, { hash: string; confirmed: boolean; review?: boolean }> };

/** A short hash of a line's words (case and spacing do not count), to notice when a confirmed line changed. */
export function lineHash(text: string): string {
	let hash = 0x811c9dc5;
	for (const char of text.toLowerCase().replace(/\s+/g, " ").trim()) {
		hash ^= char.codePointAt(0)!;
		hash = Math.imul(hash, 0x01000193) >>> 0;
	}
	return hash.toString(16).padStart(8, "0");
}

/**
 * The lines recorded takes cover, from take names the voice-over recorder gives (`Voice 3 · A03` or
 * `Voice 3 · A03–A05`, a range in script order).
 */
export function takeCoverage(lines: readonly ScriptLine[], takeNames: readonly string[]): Map<string, string> {
	const order = lines.flatMap((line) => (line.code ? [line.code] : []));
	const covered = new Map<string, string>();
	for (const name of takeNames) {
		const match = /·\s*([A-Za-z]{1,4}\d{1,4}[a-z]?)(?:\s*[–-]\s*([A-Za-z]{1,4}\d{1,4}[a-z]?))?\s*$/.exec(name);
		if (!match) continue;
		const from = order.indexOf(match[1].toUpperCase()), to = order.indexOf((match[2] ?? match[1]).toUpperCase());
		if (from < 0 || to < 0) continue;
		for (let i = Math.min(from, to); i <= Math.max(from, to); i++) if (!covered.has(order[i])) covered.set(order[i], name);
	}
	return covered;
}

const assetPath = (visual: PlanVisual) => (typeof visual.asset === "string" ? visual.asset : visual.asset?.path);

function checkVisual(visual: PlanVisual | undefined, has: { file: (path: string) => boolean; media: (id: string) => boolean }, optional = false): VisualCheck {
	if (!visual) return { status: "none" };
	const path = assetPath(visual);
	const found = (path !== undefined && has.file(path)) || (visual.mediaId !== undefined && has.media(visual.mediaId));
	const what = [visual.note, path ?? (visual.mediaId ? `media ${visual.mediaId}` : undefined)].filter(Boolean).join(" · ") || undefined;
	return {
		status: found ? "have" : optional || visual.optional ? "optional" : "missing",
		...(visual.kind ? { kind: visual.kind } : {}), ...(what ? { what } : {}), ...(!found && visual.source ? { source: visual.source } : {}),
	};
}

/** The checklist for the script's coded lines, and the state to keep for the next run. */
export function buildChecklist({ lines, plan = {}, voiceFiles, takeNames = [], has, previous, confirm = [] }: {
	lines: readonly ScriptLine[]; plan?: Plan; voiceFiles: ReadonlySet<string>; takeNames?: readonly string[];
	has: { file: (path: string) => boolean; media: (id: string) => boolean };
	previous?: ChecklistState | null; confirm?: readonly string[];
}): { items: ChecklistItem[]; state: ChecklistState } {
	const takes = takeCoverage(lines, takeNames);
	const confirming = new Set(confirm.map((code) => code.toUpperCase()));
	const items: ChecklistItem[] = [];
	for (const line of lines) {
		if (!line.code) continue;
		const entry = plan[line.code];
		const hash = lineHash(line.text);
		const before = previous?.items[line.code];
		const changed = before !== undefined && before.hash !== hash;
		const voicePath = entry?.voice?.path;
		const recorded = voiceFiles.has(line.code) ? `voice/${line.code}` : voicePath && has.file(voicePath) ? voicePath : takes.get(line.code);
		items.push({
			code: line.code, text: line.text, hash,
			voice: recorded ? { recorded: true, by: recorded } : { recorded: false },
			visual: checkVisual(entry?.visual, has),
			alternatives: (entry?.visual?.alternatives ?? []).map((alternative) => checkVisual(alternative, has, true)),
			confirmed: confirming.has(line.code) || (!changed && before?.confirmed === true),
			// Flagged until it is confirmed again, also on later runs.
			review: !confirming.has(line.code) && (before?.review === true || (changed && before?.confirmed === true)),
		});
	}
	return { items, state: { version: 1, items: Object.fromEntries(items.map((item) => [item.code, { hash: item.hash, confirmed: item.confirmed, ...(item.review ? { review: true } : {}) }])) } };
}

/** What is still to do, counted. */
export function checklistSummary(items: readonly ChecklistItem[]) {
	return {
		lines: items.length,
		voiceMissing: items.filter((item) => !item.voice.recorded).map((item) => item.code),
		visualMissing: items.filter((item) => item.visual.status === "missing").map((item) => item.code),
		noVisual: items.filter((item) => item.visual.status === "none").map((item) => item.code),
		optional: items.filter((item) => item.visual.status === "optional" || item.alternatives.some((alternative) => alternative.status !== "have")).map((item) => item.code),
		review: items.filter((item) => item.review).map((item) => item.code),
		confirmed: items.filter((item) => item.confirmed).length,
	};
}

const visualText = (visual: VisualCheck) => {
	const label = { have: "have", missing: "MISSING", optional: "optional, missing", none: "no visual planned" }[visual.status];
	const detail = [visual.kind, visual.what].filter(Boolean).join(": ");
	return `${label}${detail ? ` (${detail})` : ""}${visual.source ? ` → ${visual.source}` : ""}`;
};

/** A Markdown checklist: one item per line, ticked when confirmed. */
export function formatChecklist(items: readonly ChecklistItem[], title: string): string {
	const summary = checklistSummary(items);
	const out = [
		`# Checklist: ${title}`, "",
		`${summary.lines} lines · voice missing ${summary.voiceMissing.length} · visual missing ${summary.visualMissing.length} · no visual ${summary.noVisual.length} · to review ${summary.review.length} · confirmed ${summary.confirmed}`, "",
	];
	for (const item of items) {
		out.push(`- [${item.confirmed ? "x" : " "}] **${item.code}**${item.review ? " ⚠ changed since confirmed, review" : ""} ${item.text}`);
		out.push(`  - Voice: ${item.voice.recorded ? `recorded (${item.voice.by})` : "RECORD"}`);
		out.push(`  - Visual: ${visualText(item.visual)}`);
		for (const alternative of item.alternatives) out.push(`  - Alternative: ${visualText(alternative)}`);
	}
	return out.join("\n") + "\n";
}
