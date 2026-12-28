// Shows that the token scan finds planted copies and leaves unrelated code alone.
//
//   node blood/check/origin/selftest.mjs             with code of this folder and the toolkit's host as the "old tree"
//   node blood/check/origin/selftest.mjs --history   also with pieces of the fork's real tree, read from git, against fork.prints
//   --trials N   pieces to plant per kind (default 200)
//
// A piece is some lines of an old file, put in the middle of another file three ways: as it is,
// reformatted (other indents and line breaks, other quotes, no semicolons, no comments), and with
// every name changed. It fails when a piece long enough to be sure of is not found, or when the
// carrier files alone are found.
import { readFileSync, readdirSync, existsSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { facts, Side, load, LIMITS } from "./scan.mjs";
import { read, kind_of, KEYWORDS, COPYABLE } from "./words.mjs";
import { has_commit, tree, read_files } from "./git.mjs";
import { FORK } from "./fork.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, "../../..");
const args = process.argv.slice(2);
const trials = args.includes("--trials") ? Number(args[args.indexOf("--trials") + 1]) : 200;

/// The same pieces on every run.
function random(seed) {
	let a = seed | 1;
	return () => {
		a ^= a << 13;
		a ^= a >>> 17;
		a ^= a << 5;
		return (a >>> 0) / 4294967296;
	};
}

function reformatted(text) {
	const lines = text
		.split("\n")
		.map((l) => l.trim())
		.filter((l) => l && !l.startsWith("//"))
		.map((l) => l.replace(/;$/, "").replace(/"([^"'`\\\n]*)"/g, "'$1'"));
	return lines.map((l, i) => (i % 3 === 2 ? ` ${l}` : `\n        ${l}`)).join("");
}

function renamed(text) {
	const names = new Map();
	return text.replace(/(?<![\w$])[A-Za-z_$][\w$]*/g, (word) => {
		if (KEYWORDS.has(word)) return word;
		if (!names.has(word)) names.set(word, `n${names.size}q`);
		return names.get(word);
	});
}

/// Whether the tokens of `part` stand in `whole` as one run: a piece cut at lines can start inside a
/// comment or a text, and is then no piece of code.
function holds(whole, part, kind) {
	const a = read(whole, kind).hash, b = read(part, kind).hash;
	return b.length > 0 && `,${a.join(",")},`.includes(`,${b.join(",")},`);
}

const SURE = LIMITS.exact.k + LIMITS.exact.w - 1, SURE_RENAMED = LIMITS.renamed.k + LIMITS.renamed.w - 1;
const BUCKETS = [[20, LIMITS.exact.k - 1], [LIMITS.exact.k, SURE - 1], [SURE, LIMITS.renamed.k - 1], [LIMITS.renamed.k, SURE_RENAMED - 1], [SURE_RENAMED, 99], [100, 1e9]];
const bucket_of = (tokens) => BUCKETS.findIndex(([a, b]) => tokens >= a && tokens <= b);

/// Plants pieces of `old_files` in `carriers` and counts what `side` finds.
function plant(title, side, old_files, carriers, seed) {
	const next = random(seed);
	const table = BUCKETS.map(() => ({ plain: [0, 0], reformatted: [0, 0], renamed: [0, 0] }));
	const missed = [];
	let quiet = 0;
	for (const c of carriers) {
		const hits = side.probe(facts(c.path, Buffer.from(c.text))).filter((h) => h.kind === "exact" || h.kind === "renamed");
		if (hits.length) quiet++;
	}
	const sizes = [3, 4, 6, 8, 12, 20, 40];
	for (let n = 0; n < trials; n++) {
		const old = old_files[Math.floor(next() * old_files.length)];
		const lines = old.text.split("\n");
		const length = sizes[Math.floor(next() * sizes.length)];
		const start = Math.floor(next() * Math.max(1, lines.length - length));
		const piece = lines.slice(start, start + length).join("\n");
		const kind = kind_of(old.path);
		const at = bucket_of(read(piece, kind).hash.length);
		if (at < 0 || !holds(old.text, piece, kind)) { n--; if (next() < 0.01) n++; continue; }
		const carrier = carriers[Math.floor(next() * carriers.length)];
		const rows = carrier.text.split("\n");
		// In the middle of the carrier, at a line where the piece stays code: not inside a comment or a text.
		// The planted file is of the carrier's kind, as a shader pasted into JavaScript would be.
		const into = kind_of(carrier.path);
		let cut = -1;
		for (let tries = 0; tries < 8 && cut < 0; tries++) {
			const at_line = Math.floor(next() * rows.length);
			if (holds([...rows.slice(0, at_line), piece, ...rows.slice(at_line)].join("\n"), piece, into)) cut = at_line;
		}
		if (cut < 0) { n--; continue; }
		const forms = { plain: piece, reformatted: reformatted(piece), renamed: renamed(piece) };
		for (const [form, text] of Object.entries(forms)) {
			const planted = [...rows.slice(0, cut), text, ...rows.slice(cut)].join("\n");
			const hits = side.probe(facts(`planted.${into}`, Buffer.from(planted)));
			const found = hits.some((h) => h.kind === "exact" || h.kind === "renamed");
			table[at][form][0] += found ? 1 : 0;
			table[at][form][1]++;
			if (!found && at >= 4) missed.push(`${form}: ${old.path}:${start + 1}-${start + length}`);
		}
	}
	console.log(`\n${title}: ${trials} pieces of ${old_files.length} files`);
	console.log("  tokens      as it is     reformatted  names changed");
	const cell = ([found, all]) => (all ? `${found}/${all}`.padEnd(13) : "-".padEnd(13));
	BUCKETS.forEach(([a, b], i) => console.log(`  ${`${a}${b > 1e6 ? "+" : `-${b}`}`.padEnd(12)}${cell(table[i].plain)}${cell(table[i].reformatted)}${cell(table[i].renamed)}`));
	console.log(`  carrier files found without anything planted: ${quiet} of ${carriers.length}`);
	// Sure by construction: every unchanged run of k + w - 1 tokens. With names changed a run also needs
	// variety, so a few long pieces of plain lists can pass unseen.
	const sure = table.slice(2).every((row) => row.plain[0] === row.plain[1] && row.reformatted[0] >= row.reformatted[1] * 0.97) && table.slice(4).every((row) => row.renamed[0] >= row.renamed[1] * 0.9);
	for (const m of missed.slice(0, 8)) console.log(`  not found: ${m}`);
	return sure && quiet === 0;
}

const code_in = (dir) =>
	readdirSync(join(root, dir))
		.filter((name) => COPYABLE.has(kind_of(name)))
		.map((name) => ({ path: `${dir}/${name}`, text: readFileSync(join(root, dir, name), "utf8") }));

process.chdir(root);
let good = true;
console.log(`limits: ${LIMITS.exact.k} tokens as they are (sure from ${LIMITS.exact.k + LIMITS.exact.w - 1}), ${LIMITS.renamed.k} with names changed (sure from ${LIMITS.renamed.k + LIMITS.renamed.w - 1} when the run has variety)`);

// 1. Without history: the toolkit's host plays the old tree, this folder's code the new files.
{
	const old_files = code_in("blood/web/toolkit");
	const side = new Side("stand-in");
	for (const f of old_files) side.add(facts(f.path, Buffer.from(f.text)));
	good = plant("stand-in old tree (the toolkit's browser host)", side, old_files, code_in("blood/check/origin"), 7) && good;
}

// 2. With history: pieces of the fork's own files against the stored fingerprints.
if (args.includes("--history")) {
	if (!has_commit(FORK) || !existsSync(join(here, "fork.prints"))) {
		console.log(`\nthe fork's tree: commit ${FORK} or fork.prints is not here`);
		good = false;
	} else {
		const { side } = load(readFileSync(join(here, "fork.prints")), "fork");
		const wanted = tree(FORK).filter((f) => COPYABLE.has(kind_of(f.path)) && f.size > 600);
		const old_files = [];
		read_files(wanted, (f, bytes) => old_files.push({ path: f.path, text: bytes.toString("utf8") }));
		good = plant("the fork's tree, against fork.prints", side, old_files, [...code_in("blood/web/toolkit"), ...code_in("blood/check/origin")], 11) && good;
		const shaders = old_files.filter((f) => kind_of(f.path) === "wgsl");
		if (shaders.length) good = plant("the fork's shaders only", side, shaders, code_in("blood/web/toolkit"), 13) && good;
	}
}

console.log(good ? "\nPASS" : "\nFAIL");
process.exitCode = good ? 0 : 1;
