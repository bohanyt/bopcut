// Lists the feature packages for `core`, so that no feature edits another's file:
//   node check/features.mjs           writes core/features.blood and the `deps` of core/package.blood
//   node check/features.mjs --check   fails when they are not what it would write
//   node check/features.mjs --names   only prints the names, for the scripts that check and test them
//
// A feature package is a member of the workspace (workspace.blood) with a file `messages.blood`. Its
// package name is the prefix of its messages. contracts/features.md is the contract.
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const read = (path) => readFileSync(join(root, path), "utf8");

/** The folders of the workspace's members. `x/**` is every folder below `x` with a package.blood. */
function members() {
	const list = /members:\s*\[([^\]]*)\]/.exec(read("workspace.blood"));
	if (!list) throw Error("workspace.blood names no members");
	const out = [];
	const below = (folder) => {
		if (existsSync(join(root, folder, "package.blood"))) out.push(folder);
		for (const entry of readdirSync(join(root, folder), { withFileTypes: true }))
			if (entry.isDirectory()) below(`${folder}/${entry.name}`);
	};
	for (const [, member] of list[1].matchAll(/"([^"]+)"/g)) {
		if (member.endsWith("/**")) below(member.slice(0, -3));
		else out.push(member);
	}
	return out;
}

/** The names of the feature packages, in the order of their letters. */
export function features() {
	const names = [];
	for (const folder of members()) {
		if (!existsSync(join(root, folder, "messages.blood"))) continue;
		const name = /name:\s*"([^"]+)"/.exec(read(`${folder}/package.blood`))?.[1];
		if (!/^[a-z][a-z0-9]*$/.test(name ?? ""))
			throw Error(`${folder}: the name of a feature package is small letters and digits, as "example"`);
		if (["core", "feature", "project"].includes(name)) throw Error(`${folder}: "${name}" is taken`);
		names.push(name);
	}
	return names.sort();
}

function list(names) {
	const arms = names.map((name) => `        "${name}" => ${name}.call(name, ask, body, p),\n`).join("");
	return `/// The feature packages of this module, by the prefix of their messages. check/features.mjs writes this
/// file from the members of the workspace that have a \`messages.blood\`: do not edit it by hand.
namespace core

priv fn features(prefix: str, name: str, ask: std.json.DocNode, body: [u8], p: project.Project) -> feature.Reply {
    match prefix {
${arms}        _ => .Unknown,
    }
}
`;
}

/** core/package.blood with its own packages first, then `feature` and every feature package. */
function packageWith(names) {
	const text = read("core/package.blood");
	const deps = /^(\s*deps:\s*)\[(.*)\]\s*$/m.exec(text);
	if (!deps) throw Error("core/package.blood has no line of deps");
	const before = Array.from(deps[2].matchAll(/Dep \{ name: "([^"]+)" \}/g), ([, name]) => name);
	// Its own stand before `feature`; what comes after it is written anew, so a renamed package leaves nothing.
	const own = before.slice(0, before.indexOf("feature"));
	const all = [...own, "feature", ...names].map((name) => `Dep { name: "${name}" }`).join(", ");
	return text.replace(deps[0], `${deps[1]}[${all}]`);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
	const names = features();
	if (process.argv.includes("--names")) {
		console.log(names.join(" "));
		process.exit(0);
	}
	const wanted = { "core/features.blood": list(names), "core/package.blood": packageWith(names) };
	let stale = 0;
	for (const [path, text] of Object.entries(wanted)) {
		const now = existsSync(join(root, path)) ? read(path) : "";
		if (now === text) continue;
		if (process.argv.includes("--check")) {
			console.log(`FAIL ${path} is not what check/features.mjs writes: run it and commit the result`);
			stale += 1;
		} else {
			writeFileSync(join(root, path), text);
			console.log(`wrote ${path}`);
		}
	}
	console.log(`feature packages: ${names.join(", ") || "none"}`);
	process.exit(stale ? 1 : 0);
}
