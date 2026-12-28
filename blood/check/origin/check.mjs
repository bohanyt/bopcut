// Proves that the new editor in blood/ carries nothing over from the tree this repository was
// forked from. Run it from anywhere:
//
//   node blood/check/origin/check.mjs             compare with the stored fingerprints of the fork's tree
//   node blood/check/origin/check.mjs --history   make them from git's history instead, and fail if the stored ones differ
//   node blood/check/origin/check.mjs --write     write the stored fingerprints again (needs the history)
//   --main REF   the old editor of today (default origin/main); --no-main leaves it out
//   --all        print every listed and reported item, not the first few
//
// Shared with the fork's tree: fails. Shared only with the old editor's later code: listed, because
// that code was written here. README.md says what is compared and how the limits were measured.
import { readFileSync, writeFileSync, existsSync, readdirSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { git, has_commit, tree, read_files } from "./git.mjs";
import { facts, Side, store, load, LIMITS, ITEMS, key52 } from "./scan.mjs";
import { plain_sentence, word_count, kind_of, CODE } from "./words.mjs";
import { FORK } from "./fork.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, "../../..");
const STORED = join(here, "fork.prints");
const args = process.argv.slice(2);
const flag = (name) => args.includes(name);
const value = (name, otherwise) => (args.includes(name) ? args[args.indexOf(name) + 1] : otherwise);
const in_root = (list) => git(list, { cwd: root });

/// Kinds that are read from the old editor of today. Pictures and fonts there are compared by id.
const READ_FROM_MAIN = new Set([...CODE, "md", "txt", "json", "svg", "yml", "yaml", "toml"]);

/// The facts of a commit's tree. With `without`, only what that side doesn't have already.
function side_from_history(commit, title, without = null) {
	const files = tree(commit);
	if (!files) return null;
	const side = new Side(title);
	const wanted = [];
	for (const f of files) {
		if (without?.blobs.has(f.id)) continue;
		if (without && !(READ_FROM_MAIN.has(kind_of(f.path)) && f.size < 2_000_000)) side.add({ path: f.path, blob: f.id, text: [], label: [], sentence: [], name: [], numbers: [], pair: [] });
		else wanted.push(f);
	}
	read_files(wanted, (f, bytes) => {
		const got = facts(f.path, bytes);
		if (without) {
			// What the fork's tree has too is the fork's, and is asked there.
			for (const kind of ITEMS) got[kind] = got[kind].filter((item) => !without[kind].has(item.key));
			if (got.lines && without.lines.has(got.lines)) got.lines = null;
			if (got.squeezed && without.squeezed.has(got.squeezed)) got.squeezed = null;
		}
		side.add(got);
	});
	return side;
}

function new_files() {
	const listed = in_root(["ls-files", "-z", "--cached", "--others", "--exclude-standard", "--", "blood"]);
	let paths;
	if (listed !== null) paths = [...new Set(listed.split("\0").filter(Boolean))];
	else {
		// No git here: every file in the folder, but not what a build leaves behind.
		paths = [];
		const walk = (dir) => {
			for (const name of readdirSync(join(root, dir))) {
				if (name === "node_modules" || name === "pictures" || name === "vm" || name.startsWith(".blood") || name === "editor.wasm") continue;
				const path = `${dir}/${name}`;
				if (statSync(join(root, path)).isDirectory()) walk(path);
				else paths.push(path);
			}
		};
		walk("blood");
	}
	return paths.filter((p) => existsSync(join(root, p)) && statSync(join(root, p)).isFile()).sort();
}

/// The reviewed list: texts that may stay, pairs of files that were looked at, runs that were looked at.
function allowed() {
	const texts = new Set(), seen = new Set(), runs = new Set();
	const file = join(here, "allowed.txt");
	if (!existsSync(file)) return { texts, seen, runs };
	for (const row of readFileSync(file, "utf8").split(/\r?\n/)) {
		const line = row.trim();
		if (!line || line.startsWith("#")) continue;
		const [what, ...rest] = line.split(" ");
		if (what === "text") texts.add(key52(plain_sentence(rest.join(" "))));
		else if (what === "seen") seen.add(`${rest[0]}\t${rest[1]}`);
		else if (what === "run") runs.add(rest[0]);
		else throw new Error(`allowed.txt: "${row}" starts with neither "text", "seen" nor "run"`);
	}
	return { texts, seen, runs };
}

const hex = (key) => key.toString(16).padStart(13, "0");
const old_facts = new Map();

/// Where in the old file a key sits, when the history is here.
function old_line(commit, path, kind, key) {
	if (!commit) return "";
	const name = `${commit}:${path}`;
	if (!old_facts.has(name)) {
		old_facts.set(name, null);
		const id = in_root(["rev-parse", "--verify", "--quiet", name])?.trim();
		if (id) read_files([{ path, id }], (f, bytes) => old_facts.set(name, facts(path, bytes)));
	}
	const got = old_facts.get(name);
	if (!got) return "";
	if (kind === "exact" || kind === "renamed") {
		const at = got[kind] ? got[kind].indexOf(key) : -1;
		return at >= 0 ? `:${got.tokens.line[at]}` : "";
	}
	const item = got[kind]?.find((i) => i.key === key);
	return item ? `:${item.line}` : "";
}

/// Tests and made-up samples name things as they like. A one-word label is only asked of the editor itself.
const is_test = (path) => /_tests?\.blood$/.test(path) || path.includes("/samples/") || path.startsWith("blood/check/");

/// The copied toolkit against the list of what upstream has at the copied version.
function toolkit(ids) {
	const file = join(here, "toolkit.txt");
	if (!existsSync(file)) return null;
	const out = { equal: 0, declared: [], own: [], wrong: [], taken_over: [], about: "" };
	const upstream = new Map(), changed = new Map(), own = new Set();
	for (const row of readFileSync(file, "utf8").split(/\r?\n/)) {
		if (row.startsWith("# upstream:")) out.about = row.slice(11).trim();
		const line = row.replace(/\s+#.*$/, "").trim();
		if (!line || line.startsWith("#")) continue;
		const [a, b, c] = line.split(/\s+/);
		if (a === "changed") changed.set(b, c);
		else if (a === "own") own.add(b);
		else upstream.set(b, a);
	}
	for (const [path, both] of ids) {
		const in_pkg = path.startsWith("blood/pkg/");
		if (!in_pkg && !upstream.has(path)) continue;
		const is = (id) => id !== undefined && both.includes(id);
		if (is(upstream.get(path))) out.equal++;
		else if (!in_pkg) out.taken_over.push(path);
		else if (is(changed.get(path))) out.declared.push(path);
		else if (own.has(path)) out.own.push(path);
		else out.wrong.push(upstream.has(path) || changed.has(path) ? `${path} differs from upstream, and toolkit.txt doesn't say so` : `${path} is not a file of upstream, and toolkit.txt doesn't call it ours`);
	}
	return out;
}

const SHIPPED = /\.(woff2?|ttf|otf|png|jpe?g|webp|avif|gif|svg|ico|mp3|wav|ogg|mp4|webm|glb|gltf)$/i;
const FROM = /(?:\bfrom\s*|\bimport\s*\(?\s*)["']([^"']+)["']|(?:\bsrc|\bhref)\s*=\s*["']([^"']+)["']|url\(\s*["']?([^"')]+)/g;

/// What blood/NOTICES.md has to name: every copied package and its version, every font, picture or
/// sound in blood/, and everything the page takes from another address or an installed package.
function notices(paths) {
	const file = join(root, "blood/NOTICES.md");
	if (!existsSync(file)) return ["blood/NOTICES.md is missing"];
	const text = readFileSync(file, "utf8");
	const missing = [];
	const need = (what, why) => {
		if (!text.includes(what)) missing.push(`blood/NOTICES.md does not name ${what} (${why})`);
	};
	for (const path of paths) {
		const pkg = /^blood\/pkg\/([^/]+)\/package\.blood$/.exec(path);
		if (pkg) need(`pkg/${pkg[1]}`, "a copied package");
		if (path.startsWith("blood/pkg/")) continue;
		if (SHIPPED.test(path)) need(path.slice(6), "a font, picture or sound");
		if (!path.startsWith("blood/web/") || !/\.(js|mjs|html|css)$/.test(path)) continue;
		for (const m of readFileSync(join(root, path), "utf8").matchAll(FROM)) {
			// An import of a bare name is an installed package. Anything with an address is from elsewhere.
			const asked = m[1] ?? m[2] ?? m[3];
			const package_name = m[1] !== undefined && /^[\w@][\w@/.-]*$/.test(asked) && !asked.startsWith(".");
			if (package_name || /^(https?:)?\/\//.test(asked)) need(asked, `asked for by ${path}`);
		}
	}
	if (paths.some((p) => p.startsWith("blood/web/toolkit/"))) need("web/toolkit", "the copied browser host");
	const kit = join(here, "toolkit.txt");
	const version = existsSync(kit) ? /^# upstream: \S+ (\S+)/m.exec(readFileSync(kit, "utf8"))?.[1] : null;
	if (version) need(version, "the version of the copied toolkit");
	return missing;
}

function main() {
	const started = Date.now();
	// git is asked from the repository, wherever the check was started.
	process.chdir(root);
	const history = has_commit(FORK);
	let fork, source;
	if (flag("--history") || flag("--write") || !existsSync(STORED)) {
		if (!history) {
			console.log(`Cannot run: commit ${FORK} is not in this checkout${existsSync(STORED) ? "" : " and fork.prints is missing"}. Fetch it: git fetch --depth=1 origin ${FORK}`);
			return 2;
		}
		fork = side_from_history(FORK, "fork");
		source = "git's history";
		const bytes = store(fork, { commit: FORK, tree: in_root(["rev-parse", `${FORK}^{tree}`]).trim() });
		if (flag("--write")) {
			writeFileSync(STORED, bytes);
			console.log(`wrote fork.prints: ${bytes.length} bytes, ${fork.paths.length} files`);
		} else if (existsSync(STORED) && !readFileSync(STORED).equals(bytes)) {
			console.log("FAIL  fork.prints is not what the history gives. Write it again with --write.");
			return 1;
		} else if (existsSync(STORED)) source = "git's history, and the stored fingerprints are the same";
	} else {
		const got = load(readFileSync(STORED), "fork");
		if (got.head.commit !== FORK || JSON.stringify(got.head.limits) !== JSON.stringify(LIMITS)) {
			console.log(`FAIL  fork.prints was made for another commit or with other limits. Write it again with --write.`);
			return 1;
		}
		fork = got.side;
		source = "the stored fingerprints";
	}

	const main_ref = flag("--no-main") ? null : value("--main", "origin/main");
	const main_commit = main_ref ? in_root(["rev-parse", "--verify", "--quiet", `${main_ref}^{commit}`])?.trim() : null;
	const today = main_commit ? side_from_history(main_commit, "today", fork) : null;

	const ok = allowed();
	const paths = new_files();
	const fails = [], listed = [], reported = [], small = [];
	const together = new Map();
	const ids = new Map();
	let compared = 0;
	for (const path of paths) {
		const bytes = readFileSync(join(root, path));
		// The copied toolkit has an origin of its own. Only whole files of it are compared.
		const third_party = path.startsWith("blood/pkg/");
		const got = facts(path, bytes, third_party);
		ids.set(path, [got.blob, got.blob_lf]);
		if (!third_party) compared++;
		for (const side of [fork, today]) {
			if (!side) continue;
			const bad = side === fork ? fails : listed;
			const soft = side === fork ? reported : listed;
			for (const hit of side.probe(got)) {
				const item = { path, ...hit, side: side.title };
				const words = hit.kind === "sentence" ? word_count(hit.shown) : 0;
				if (hit.kind === "small") small.push(item);
				else if (hit.kind === "pair" || hit.kind === "name") {
					// One alone is chance. Many with one old file say that file was at hand: counted below.
					const name = `${side.title}\t${hit.kind}\t${path}\t${hit.old}`;
					together.set(name, [...(together.get(name) ?? []), item]);
				} else if (hit.kind === "label" && is_test(path)) continue;
				else if ((hit.kind === "text" || hit.kind === "label" || hit.kind === "sentence") && ok.texts.has(hit.key)) continue;
				else if (hit.kind === "numbers" || (hit.kind === "sentence" && words < LIMITS.sentence_fails)) soft.push(item);
				else if ((hit.kind === "exact" || hit.kind === "renamed") && hit.keys.every((k) => ok.runs.has(hex(k)))) continue;
				else bad.push(item);
			}
		}
	}

	for (const [name, items] of together) {
		const [side, kind, path, old] = name.split("\t");
		const lines = items.map((i) => i.line);
		const what = kind === "pair" ? "named numbers" : "names";
		const item = { path, kind: kind === "pair" ? "table" : "names", line: Math.min(...lines), to: Math.max(...lines), old, first: items[0], shown: `${items.length} ${what}: ${items.slice(0, 6).map((i) => i.shown).join(kind === "pair" ? "; " : " ")}`, side };
		// Names are only counted in Blood: in JavaScript the shared ones are the browser's.
		const many = kind === "pair" ? items.length >= LIMITS.table : path.endsWith(".blood") && items.length >= LIMITS.names;
		if (side !== "fork") {
			if (many) listed.push(item);
		} else if (many && !ok.seen.has(`${path}\t${old}`)) fails.push(item);
		else if (many || (kind === "name" && path.endsWith(".blood"))) reported.push(item);
	}

	const all = flag("--all");
	const where = (item, commit) => {
		const asked = item.first ?? item;
		return `${item.old}${old_line(commit, item.old.split(", ")[0], asked.kind, asked.key)}`;
	};
	const said = { bytes: "has the bytes of", lines: "is, but for line ends,", squeezed: "is, but for spaces,", exact: "shares a run of tokens with", renamed: "shares a run of tokens, names apart, with", text: "has a text of", label: "has a one-word label of", sentence: "has a sentence of", numbers: "has a row of numbers of", table: "shares named numbers with", names: "shares names with" };
	const show = (item, commit) => {
		const lines = item.to > item.line ? `${item.line}-${item.to}` : `${item.line}`;
		const key = item.kind === "exact" || item.kind === "renamed" ? ` [run ${item.keys.map(hex).join(" ")}]` : "";
		return `${item.path}:${lines}  ${said[item.kind]} ${where(item, commit)}  (${String(item.shown).slice(0, 110)})${key}`;
	};

	console.log(`Origin of blood/: ${compared} files compared, ${paths.length - compared} of the copied toolkit apart`);
	console.log(`fork's tree: ${FORK.slice(0, 9)}, ${fork.paths.length} files, from ${source}`);
	console.log(today ? `old editor today: ${main_ref} ${main_commit.slice(0, 9)}, ${today.paths.length} files that the fork's tree does not have` : `old editor today: not compared${main_ref ? ` (${main_ref} is not in this checkout)` : ""}`);
	console.log(`limits: a shared run of ${LIMITS.exact.k} tokens (every run of ${LIMITS.exact.k + LIMITS.exact.w - 1} is seen), of ${LIMITS.renamed.k} with other names (${LIMITS.renamed.k + LIMITS.renamed.w - 1})`);

	console.log(`\nSHARED WITH THE FORK'S TREE: ${fails.length}`);
	for (const item of fails) console.log(`  FAIL  ${show(item, history ? FORK : null)}`);
	if (fails.length) console.log("  Write it new. If it is chance or a standard word, say so in allowed.txt.");

	const kit = toolkit(ids);
	if (kit) {
		console.log(`\nCOPIED TOOLKIT (${kit.about || "see toolkit.txt"})`);
		console.log(`  ${kit.equal} files equal upstream, ${kit.declared.length} changed as toolkit.txt says, ${kit.own.length} of our own${kit.taken_over.length ? `, ${kit.taken_over.length} of the browser host changed since the copy` : ""}`);
		for (const line of kit.wrong) console.log(`  FAIL  ${line}`);
	} else console.log("\nCOPIED TOOLKIT: third-party, not compared with its upstream (toolkit.txt is missing)");

	if (small.length) {
		console.log(`\nTOO SMALL TO TELL: ${small.length}`);
		for (const item of small) console.log(`  ${item.path}  (${item.shown}) = ${item.old}`);
	}

	const group = (items) => {
		const by = new Map();
		for (const item of items) by.set(item.kind, [...(by.get(item.kind) ?? []), item]);
		return by;
	};
	const print = (items, commit, first) => {
		for (const [kind, of_kind] of group(items)) {
			console.log(`  ${kind}: ${of_kind.length}`);
			for (const item of all ? of_kind : of_kind.slice(0, first)) console.log(`    ${show(item, commit)}`);
			if (!all && of_kind.length > first) console.log(`    … ${of_kind.length - first} more with --all`);
		}
	};
	console.log(`\nREPORTED, FORK'S TREE (below the limits or looked at already; read, not a failure): ${reported.length}`);
	print(reported, history ? FORK : null, 12);
	if (today) {
		console.log(`\nLISTED, OLD EDITOR'S OWN LATER CODE (written here, not a failure): ${listed.length}`);
		print(listed, main_commit, 6);
	}

	const unnamed = notices(paths);
	console.log(`\nNOTICES: ${unnamed.length ? "" : "every copied part is named in blood/NOTICES.md"}`);
	for (const line of unnamed) console.log(`  FAIL  ${line}`);

	const bad = fails.length + (kit ? kit.wrong.length : 0) + unnamed.length;
	console.log(`\n${bad ? `FAIL: ${bad}` : "PASS"}  (${((Date.now() - started) / 1000).toFixed(1)} s, ${Math.round(process.resourceUsage().maxRSS / 1024)} MB at most)`);
	return bad ? 1 : 0;
}

process.exitCode = main();
