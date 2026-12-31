// Compares check/BEHAVIOUR.md with docs/behaviour.md as it is on `main`, so that a new rule there is
// noticed here. Without a file it asks git for the one on origin/main.
//   node check/behaviour.mjs [FILE]
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

/** The cells of each row of the tables in a text, without heads. A "|" in code marks or after "\" is text. */
export function rowsOf(text) {
	const out = [];
	let isHead = true;
	for (const line of text.replaceAll("\r", "").split("\n")) {
		if (!line.startsWith("|")) {
			isHead = true;
			continue;
		}
		if (/^\|[\s:|-]+\|$/.test(line)) isHead = false;
		else if (!isHead) out.push(line.replace(/^\|/, "").replace(/\|\s*$/, "").split(/(?<!\\)\|/).map((cell) => cell.trim()));
	}
	return out;
}

/** What is wrong, a line each. `read` gives the text of a file under blood/, or null. */
export function compare(theirs, ours, read) {
	const wrong = [];
	const [there, here] = [theirs, ours].map((text) => rowsOf(text).map(([title]) => title));
	if (!there.length) return ["docs/behaviour.md has no rows: its form changed, and this check has to follow."];
	for (const title of there) if (!here.includes(title)) wrong.push(`docs/behaviour.md has a row that is not in check/BEHAVIOUR.md: "${title}". Add it with the test that holds it, or as open with whose part it is.`);
	for (const title of here) if (!there.includes(title)) wrong.push(`check/BEHAVIOUR.md has a row that docs/behaviour.md has not: "${title}".`);
	for (const [n, title] of here.entries()) if (here.indexOf(title) !== n) wrong.push(`"${title}" is there twice.`);
	for (const [title, , held = ""] of rowsOf(ours)) {
		const tests = [...held.matchAll(/`([\w/.-]+_tests\.blood|[\w/.-]+\.(?:mjs|ps1))` "([^"]+)"/g)];
		if (!tests.length && !/^open: \S/.test(held)) wrong.push(`"${title}" names no test and is not open.`);
		for (const [, file, name] of tests) {
			const text = read(file);
			if (text === null) wrong.push(`"${title}": there is no ${file}.`);
			// The runs in check/ give the name to their own check.
			else if (!(/^check\//.test(file) ? [`"${name}"`] : [`test "${name}"`, `test("${name}"`]).some((words) => text.includes(words))) wrong.push(`"${title}": ${file} has no test "${name}".`);
		}
	}
	return wrong;
}

if (process.argv[1] && fileURLToPath(import.meta.url).toLowerCase() === process.argv[1].replaceAll("\\", "/").replaceAll("/", process.platform === "win32" ? "\\" : "/").toLowerCase()) {
	const at = new URL("../", import.meta.url);
	const text = (path) => {
		const url = new URL(path, at);
		return existsSync(url) ? readFileSync(url, "utf8") : null;
	};
	const theirs = process.argv[2] ? readFileSync(process.argv[2], "utf8") : execFileSync("git", ["show", "origin/main:docs/behaviour.md"], { encoding: "utf8", cwd: fileURLToPath(at), maxBuffer: 1 << 26 });
	const ours = text("check/BEHAVIOUR.md");
	const wrong = compare(theirs, ours, text);
	for (const line of wrong) console.error(line);
	const rows = rowsOf(ours);
	const open = rows.filter(([, , held]) => held.startsWith("open:")).length;
	const inPart = rows.filter(([, , held]) => /\. Open: /.test(held)).length;
	console.log(`${rows.length} rows: ${rows.length - open - inPart} held, ${inPart} held in part, ${open} open`);
	process.exitCode = wrong.length ? 1 : 0;
}
