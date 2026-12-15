// Shared by the CLI scripts that read their options with node:util parseArgs.

const NUMBER = String.raw`-?(?:\d+(?:\.\d*)?|\.\d+)`;
/** A negative number, or a list of numbers that starts with one (`--area -4,10,30,20`). */
const NEGATIVE_NUMBER = new RegExp(String.raw`^-(?:\d+(?:\.\d*)?|\.\d+)(?:,\s*${NUMBER})*$`);

/**
 * `--loudness -14` read as `--loudness=-14`. parseArgs takes a value that starts with a dash for a
 * flag and refuses the option as ambiguous; a negative number (or a list of numbers that starts with
 * one) after an option is always its value here.
 */
export function joinNegativeValues(args: readonly string[]): string[] {
	const joined: string[] = [];
	for (let index = 0; index < args.length; index++) {
		const arg = args[index];
		const next = args[index + 1];
		if (/^--[^=]+$/.test(arg) && next !== undefined && NEGATIVE_NUMBER.test(next)) {
			joined.push(`${arg}=${next}`);
			index++;
		} else {
			joined.push(arg);
		}
	}
	return joined;
}
