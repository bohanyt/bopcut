// Picks the clips of a measurement: read sentences with their text, of the set FLEURS (CC BY 4.0).
//   node clips.mjs OUT LANGUAGE COUNT       LANGUAGE as in the set: id_id, en_us
// Writes OUT/clips.json, `[{ id, text, long, names }]`, `names` the words in it that have a capital inside a sentence,
// and OUT/ID.raw: 16 000 samples a second, 16 bits.
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";

const [out, language, count] = process.argv.slice(2);
const FROM = `https://huggingface.co/datasets/google/fleurs/resolve/70bb2e84b976b7e960aa89f1c648e09c59f894dd/data/${language}`;
const run = (...words) => execFileSync(words[0], words.slice(1), { stdio: ["ignore", "ignore", "inherit"] });

mkdirSync(`${out}/all`, { recursive: true });
run("curl", "-sSfL", "--retry", "5", "-o", `${out}/test.tsv`, `${FROM}/test.tsv`);
run("curl", "-sSfL", "--retry", "5", "-o", `${out}/test.tar.gz`, `${FROM}/audio/test.tar.gz`);
run("tar", "-xzf", `${out}/test.tar.gz`, "-C", `${out}/all`, "--strip-components=1");

// Each sentence once, whoever read it first. None longer than what the model hears at once.
const seen = new Set();
const rows = readFileSync(`${out}/test.tsv`, "utf8").split("\n").map((line) => line.split("\t"))
	.filter(([id, file, , text, , samples]) => file && text && samples < 28 * 16_000 && !seen.has(id) && seen.add(id));
const step = Math.max(1, rows.length / Number(count));
const clips = [];
for (let i = 0; i < Number(count) && Math.floor(i * step) < rows.length; i++) {
	const [, file, raw, text, , samples] = rows[Math.floor(i * step)];
	const id = `c${i}`;
	run("ffmpeg", "-v", "error", "-y", "-i", `${out}/all/${file}`, "-ac", "1", "-ar", "16000", "-f", "s16le", `${out}/${id}.raw`);
	// "di Bali", but not the first word of a sentence.
	const names = [...raw.matchAll(/(?<![.!?"“:]\s*)(?<=\s["“(]?)\p{Lu}[\p{L}\p{N}'’-]+/gu)].map(([word]) => word);
	clips.push({ id, text, long: samples / 16_000, names: [...new Set(names)] });
}
writeFileSync(`${out}/clips.json`, JSON.stringify(clips));
console.log(`${clips.length} clips, ${Math.round(clips.reduce((sum, { long }) => sum + long, 0))} s`);
