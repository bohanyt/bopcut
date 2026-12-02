// The lines of a project's script, for the Script panel (shared by the server and the editor; pure).

/** One line: its code (`A01`) when the script uses codes, and its text. */
export type ScriptLine = { code: string | null; text: string };

/** `A01. Text`, `B12a: Text` or `C3) Text`: the coded lines `agent assemble` reads. */
export const SCRIPT_LINE_CODE = /^\s*([A-Za-z]{1,4}\d{1,4}[a-z]?)\s*[.:)]\s+(.+?)\s*$/;

/**
 * The coded lines of a script when it has any (headings and notes between them are left out);
 * otherwise every non-empty line, so a plain text works too.
 */
export function scriptLines(text: string): ScriptLine[] {
	const raw = text.split(/\r?\n/);
	const coded = raw.flatMap((line): ScriptLine[] => {
		const match = SCRIPT_LINE_CODE.exec(line);
		return match ? [{ code: match[1].toUpperCase(), text: match[2] }] : [];
	});
	if (coded.length) return coded;
	return raw.map((line) => line.trim()).filter(Boolean).map((line) => ({ code: null, text: line }));
}

/** Codes used by more than one line, in script order. Takes and `agent assemble` go by the codes, so each must be unique. */
export function duplicateCodes(lines: ScriptLine[]): string[] {
	const seen = new Set<string>();
	const twice = new Set<string>();
	for (const { code } of lines) {
		if (!code) continue;
		if (seen.has(code)) twice.add(code);
		seen.add(code);
	}
	return [...twice];
}

/** The refusal for a script whose codes repeat (for agents and the API); null when they are unique. */
export function duplicateCodesError(text: string): string | null {
	const codes = duplicateCodes(scriptLines(text));
	return codes.length ? `Line code ${codes.join(", ")} is used more than once. Give each line its own code: voice takes and assemble go by them.` : null;
}
