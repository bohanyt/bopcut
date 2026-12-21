// The takes of a project as files somebody else can use: one recording per script line, named by the line's
// code, and a list of what each one says and where it plays (pure; take-files-server.ts reads and writes).
import { safeName } from "@/agent/export";
import type { ScriptLine } from "@/agent/script-lines";
import { en } from "@/i18n/en";
import { ID_NAMES } from "@/i18n/id-names";
import { linesOfTake, takeNumber } from "./script-store";

export type TakeMedia = { id: string; name: string; seconds: number | null; /** With its dot: `.wav`. */ extension: string };
/** A clip that plays a take: seconds of its timeline, and where in the recording it starts. */
export type TakeClip = { mediaId: string; at: number; duration: number; from: number; speed?: number };

export type TakeFile = {
	file: string;
	/** The codes of the script lines it says; empty for a take recorded without the script. */
	lines: string[];
	/** Their text, as the script has it now. */
	text: string[];
	/** The take's name in the project. */
	name: string;
	seconds: number | null;
	/** Where the recording plays, in seconds; empty when the take is not on the timeline. */
	parts: Omit<TakeClip, "mediaId">[];
};
/** `takes.json`. `missing`: coded lines nobody has recorded. */
export type TakeList = { version: 1; project: { id: string; name: string }; takes: TakeFile[]; missing: string[] };

const NAMES = [en["recording.assetName"], ID_NAMES["recording.assetName"]];

/** Whether the recorder named this sound, or it is named after lines of the script: it is a take. */
export const isTake = (name: string): boolean => takeNumber(name, NAMES) !== null || linesOfTake(name) !== null;

const round = (seconds: number) => Math.round(seconds * 1000) / 1000;

/**
 * Which recordings to save, in the order of the script. Of several takes of a line, the one on the timeline;
 * when none is, the last one recorded. A take without lines is saved only when it plays on the timeline.
 */
export function planTakeFiles({ lines, media, clips }: { lines: readonly ScriptLine[]; media: readonly TakeMedia[]; clips: readonly TakeClip[] }): {
	takes: (TakeFile & { mediaId: string })[]; missing: string[];
} {
	const codes = lines.flatMap(({ code }) => code ?? []);
	const textOf = new Map(lines.map(({ code, text }) => [code, text]));
	const found = media.flatMap((item) => {
		const name = item.name.replace(/\.wav$/i, "");
		if (!isTake(name)) return [];
		const range = linesOfTake(name);
		const parts = clips.filter(({ mediaId }) => mediaId === item.id).sort((a, b) => a.at - b.at);
		const [from, to] = (range ?? []).map((code) => codes.indexOf(code));
		// A line taken out of the script since keeps its code in the name.
		const says = !range ? [] : from >= 0 && to >= 0 ? codes.slice(Math.min(from, to), Math.max(from, to) + 1) : [...new Set(range)];
		return [{ item, name, number: takeNumber(name, NAMES) ?? 0, says, parts }];
	});
	const played = found.filter(({ parts }) => parts.length);
	const covered = new Set(played.flatMap(({ says }) => says));
	const last = new Map<string, (typeof found)[number]>();
	for (const take of found) {
		if (take.parts.length || !take.says.length || take.says.every((code) => covered.has(code))) continue;
		const other = last.get(take.says.join());
		if (!other || take.number > other.number) last.set(take.says.join(), take);
	}
	const place = ({ says }: (typeof found)[number]) => { const at = says.length ? codes.indexOf(says[0]) : -1; return at < 0 ? Infinity : at; };
	const at = ({ parts }: (typeof found)[number]) => parts[0]?.at ?? Infinity;
	const chosen = [...played, ...last.values()].sort((a, b) => (place(a) === place(b) ? 0 : place(a) - place(b)) || (at(a) === at(b) ? a.number - b.number : at(a) - at(b)));
	const used = new Set<string>();
	const takes = chosen.map(({ item, name, says, parts }) => {
		const base = says.length ? (says.length > 1 ? `${says[0]}-${says.at(-1)}` : says[0]) : safeName(name) || "take";
		let file = base + item.extension;
		for (let n = 2; used.has(file.toLowerCase()); n++) file = `${base}-${n}${item.extension}`;
		used.add(file.toLowerCase());
		return {
			mediaId: item.id, file, lines: says, text: says.flatMap((code) => textOf.get(code) ?? []), name,
			seconds: item.seconds === null ? null : round(item.seconds),
			parts: parts.map((part) => ({ at: round(part.at), duration: round(part.duration), from: round(part.from), ...(part.speed !== undefined && { speed: part.speed }) })),
		};
	});
	const said = new Set(takes.flatMap((take) => take.lines));
	return { takes, missing: codes.filter((code) => !said.has(code)) };
}
