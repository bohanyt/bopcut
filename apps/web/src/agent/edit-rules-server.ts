// The rule candidates of the person's edit log for get_brief: kinds of edit they made to agent-made clips
// the same way in three separate actions (see summarizeEdits). Read from the newest logs' tails only, so
// a brief stays quick however long the logs grow.
import { promises as fs } from "node:fs";
import path from "node:path";
import type { EditLine } from "./edit-log";
import { summarizeEdits } from "./edits-summary";

/** The logs read: the most recently changed ones. */
const MAX_FILES = 20;
/** How much of the end of each log is read. */
const TAIL_BYTES = 128 * 1024;
/** How many candidates a brief lists. */
const MAX_CANDIDATES = 5;
/** A typical change longer than this (a whole deleted clip, say) is left out of the brief. */
const MAX_TYPICAL_CHARS = 200;

export type RuleCandidate = {
	track: string;
	elementType: string;
	field: string;
	/** Separate actions on agent-made clips that changed this field. */
	edits: number;
	projects: number;
	/** The median numeric change, when the values are numbers. */
	medianDelta: number | null;
	/** The change made most often; null when it is too long to list. */
	typical: { from: unknown; to: unknown } | null;
};

/** A line summarizeEdits can group: a set names its field. */
const isEditLine = (line: unknown): line is EditLine => {
	if (!line || typeof line !== "object") return false;
	const { track, elementType, kind, field } = line as Partial<EditLine>;
	return typeof track === "string" && typeof elementType === "string" && (kind === "add" || kind === "delete" || (kind === "set" && typeof field === "string"));
};

async function readTail(file: string): Promise<string> {
	const handle = await fs.open(file, "r");
	try {
		const { size } = await handle.stat();
		const start = Math.max(0, size - TAIL_BYTES);
		const buffer = Buffer.alloc(size - start);
		await handle.read(buffer, 0, buffer.length, start);
		// A tail that starts mid-file starts mid-line: that piece is no whole JSON object and is left out
		// with the other lines that do not parse.
		return buffer.toString("utf8");
	} finally {
		await handle.close();
	}
}

/** Up to five rule candidates from the workspace's edit logs, the most repeated first; none when there is no log. */
export async function readRuleCandidates({ workspace }: { workspace: string }): Promise<RuleCandidate[]> {
	const dir = path.join(workspace, "edits");
	const names = await fs.readdir(dir).catch(() => [] as string[]);
	const logs = (await Promise.all(names.filter((name) => name.endsWith(".jsonl")).map(async (name) => {
		const file = path.join(dir, name);
		const stat = await fs.stat(file).catch(() => null);
		return stat?.isFile() ? { file, changed: stat.mtimeMs } : null;
	}))).filter((log) => log !== null).sort((a, b) => b.changed - a.changed).slice(0, MAX_FILES);
	const lines: EditLine[] = [];
	for (const { file } of logs) {
		const text = await readTail(file).catch(() => "");
		for (const line of text.split(/\r?\n/)) {
			if (!line.trim()) continue;
			try {
				const parsed: unknown = JSON.parse(line);
				if (isEditLine(parsed)) lines.push(parsed);
			} catch {
				// A line cut short by a crash is left out.
			}
		}
	}
	return summarizeEdits(lines)
		.filter((entry) => entry.ruleCandidate)
		.sort((a, b) => b.agentEdits - a.agentEdits || b.projects - a.projects)
		.slice(0, MAX_CANDIDATES)
		.map(({ track, elementType, field, agentEdits, projects, medianDelta, typical }) => {
			const [from, to] = typical as [unknown, unknown];
			return {
				track, elementType, field, edits: agentEdits, projects, medianDelta,
				typical: JSON.stringify(typical).length > MAX_TYPICAL_CHARS ? null : { from, to },
			};
		});
}
