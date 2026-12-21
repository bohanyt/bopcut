// Updating a project from a folder made elsewhere (its videos, 3D models and script in a newer version): which
// file of the folder is which file of the project (pure; update-folder-server.ts compares and replaces them).
import { scriptLines } from "./script-lines";

/** A file of the project: the names it goes by (its file name, the path or name it was imported from). */
export type KnownFile = { id: string; names: string[] };

const parts = (file: string) => file.normalize("NFC").toLowerCase().split(/[\\/]/).filter(Boolean);

/** How much of two paths is the same, counted from the file name: 0 for another name, 2 for `v1/3d/car.glb` and `v2/3d/car.glb`. */
function sharedEnd(a: string[], b: string[]): number {
	let shared = 0;
	while (shared < a.length && shared < b.length && a[a.length - 1 - shared] === b[b.length - 1 - shared]) shared++;
	return shared;
}

/**
 * Pairs the files of a folder with the project's files of the same name. Of several with that name, the one whose
 * folders match best; when that does not tell, the file is `unsure` with all it could be. A file the project does
 * not have is `added`.
 */
export function matchFolder({ files, known }: { files: readonly string[]; known: readonly KnownFile[] }): {
	pairs: { file: string; id: string }[]; unsure: { file: string; ids: string[] }[]; added: string[];
} {
	const names = known.map(({ id, names }) => ({ id, names: names.map(parts) }));
	const shared = files.map((file) => { const own = parts(file); return names.map((each) => Math.max(0, ...each.names.map((name) => sharedEnd(own, name)))); });
	const best = (scores: number[]) => { const top = Math.max(0, ...scores); return top ? scores.flatMap((score, index) => score === top ? [index] : []) : []; };
	const ofFile = shared.map(best);
	const ofKnown = names.map((_, index) => best(shared.map((scores) => scores[index])));
	const pairs: { file: string; id: string }[] = [], unsure: { file: string; ids: string[] }[] = [], added: string[] = [];
	const paired = new Set<number>();
	files.forEach((file, index) => {
		const [only, ...others] = ofFile[index];
		if (only === undefined || others.length || ofKnown[only].length !== 1 || ofKnown[only][0] !== index) return;
		paired.add(only);
		pairs.push({ file, id: names[only].id });
	});
	const done = new Set(pairs.map(({ file }) => file));
	files.forEach((file, index) => {
		if (done.has(file)) return;
		// A file of that name which is another file of the folder is not this one.
		const could = ofFile[index].filter((at) => !paired.has(at));
		if (could.length) unsure.push({ file, ids: could.map((at) => names[at].id) });
		else added.push(file);
	});
	return { pairs, unsure, added };
}

export type ScriptChange =
	| { state: "same" }
	/** `lines`: the codes whose words are new, other or gone. */
	| { state: "updated"; lines: string[] }
	/** Recorded lines say other words in the folder's script, so the project keeps its own. */
	| { state: "kept"; recorded: string[] };

const plain = (text: string) => text.replace(/\r\n?/g, "\n").trim();

/** Whether the folder's script takes the place of the project's: not when it changes the words of a line somebody has recorded. */
export function changeScript({ now, next, recorded }: { now: string | null; next: string; recorded: ReadonlySet<string> }): ScriptChange {
	if (now !== null && plain(now) === plain(next)) return { state: "same" };
	const words = (text: string) => new Map(scriptLines(text).flatMap(({ code, text }) => code ? [[code, text.replace(/\s+/g, " ").trim()] as const] : []));
	const before = words(now ?? ""), after = words(next);
	const lines = [...new Set([...after.keys(), ...before.keys()])].filter((code) => before.get(code) !== after.get(code));
	const said = lines.filter((code) => before.has(code) && recorded.has(code));
	return said.length ? { state: "kept", recorded: said } : { state: "updated", lines };
}
