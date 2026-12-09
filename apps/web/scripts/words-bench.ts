// Measures speech-to-text against hand-checked transcripts: the word error rate and how far word times
// are from the reference. Reads a folder of clips, each a reference and the words heard for it:
//
//   <name>.ref.json   [{text, start, end}] checked by hand (times in seconds), or
//   <name>.ref.txt    the plain transcript (only the error rate is measured)
//   <name>.words.json [{text, start, end}] as heard (stored words, or a /api/agent/words answer's `words`)
//
//   bun apps/web/scripts/words-bench.ts <folder> [--errors]
//
// Prints JSON: each clip and the summary (median and 90th-percentile offsets, in seconds). Nothing is
// sent anywhere; get the words first (Get words in the editor, or the words endpoint).
import { promises as fs } from "node:fs";
import path from "node:path";
import { parseSourceWords } from "../src/media/words";
import { benchSummary, compareWords, percentile, type ReferenceWord, transcriptWords } from "../src/transcription/words-bench";

function usage(message?: string): never {
	if (message) console.error(message);
	console.error("usage: words-bench.ts <folder> [--errors]");
	process.exit(2);
}

const args = process.argv.slice(2);
const showErrors = args.includes("--errors");
const [folder, ...extra] = args.filter((arg) => arg !== "--errors");
if (!folder || extra.length) usage();

const readJson = async (file: string): Promise<unknown> => JSON.parse(await fs.readFile(file, "utf8"));
/** `words` of an endpoint answer, or the list itself. */
const wordList = (value: unknown) => (value && typeof value === "object" && !Array.isArray(value) ? (value as { words?: unknown }).words : value);

async function reference(base: string): Promise<ReferenceWord[] | null> {
	try {
		const words = wordList(await readJson(`${base}.ref.json`));
		if (!Array.isArray(words)) throw new Error(`${base}.ref.json is not a list of words`);
		return words.map((word) => {
			const { text, start, end } = (word ?? {}) as { text?: unknown; start?: unknown; end?: unknown };
			if (typeof text !== "string") throw new Error(`${base}.ref.json has a word without text`);
			return typeof start === "number" && typeof end === "number" ? { text, start, end } : { text };
		});
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
	}
	try {
		return transcriptWords(await fs.readFile(`${base}.ref.txt`, "utf8"));
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
		throw error;
	}
}

const names = (await fs.readdir(folder).catch(() => usage(`cannot read ${folder}`)))
	.filter((name) => name.endsWith(".words.json"))
	.map((name) => name.slice(0, -".words.json".length))
	.sort();
if (!names.length) usage(`no <name>.words.json in ${folder}`);

const clips = [];
const results = [];
for (const name of names) {
	const base = path.join(folder, name);
	const said = await reference(base);
	if (!said) {
		console.error(`${name}: no ${name}.ref.json or ${name}.ref.txt, left out`);
		continue;
	}
	const heard = parseSourceWords(wordList(await readJson(`${base}.words.json`)));
	if (!heard) usage(`${name}.words.json is not a list of {text, start, end}`);
	const result = compareWords(said, heard);
	results.push(result);
	clips.push({
		name, reference: result.reference, wordErrorRate: result.wordErrorRate,
		substituted: result.substituted, missed: result.missed, added: result.added, timed: result.timed,
		medianStartOffset: percentile(result.startOffsets, 0.5), medianEndOffset: percentile(result.endOffsets, 0.5),
		...(showErrors && { errors: result.errors }),
	});
}
console.log(JSON.stringify({ clips, summary: benchSummary(results) }, null, 1));
