import { expect, test } from "bun:test";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";

// AGENT.md is the entry to the agent guide: short enough for tools that cap an instruction file at
// 32 KiB, with an index of the topic files under docs/agent/. The links between the guide, its topic
// files, AGENTS.md and the READMEs must lead to a file and a heading that exist.
const repository = path.resolve(import.meta.dir, "../../../..");
const read = (file: string) => readFileSync(path.join(repository, file), "utf8");
const topics = readdirSync(path.join(repository, "docs", "agent"))
	.filter((file) => file.endsWith(".md"))
	.map((file) => `docs/agent/${file}`)
	.sort();

/** The lines outside fenced code blocks. */
function prose(markdown: string): string[] {
	let fence = false;
	return markdown.split(/\r?\n/).filter((line) => {
		if (line.startsWith("```")) {
			fence = !fence;
			return false;
		}
		return !fence;
	});
}

/** The anchors GitHub gives a file's headings; a repeated heading gets -1, -2 and so on. */
function anchorsOf(markdown: string): Set<string> {
	const anchors = new Set<string>();
	const seen = new Map<string, number>();
	for (const line of prose(markdown)) {
		const heading = /^#{1,6} (.+?)\s*$/.exec(line)?.[1];
		if (!heading) continue;
		const base = heading.toLowerCase().replace(/[^\p{L}\p{N}\s_-]/gu, "").replace(/ /g, "-");
		const count = seen.get(base) ?? 0;
		seen.set(base, count + 1);
		anchors.add(count ? `${base}-${count}` : base);
	}
	return anchors;
}

/** Relative link targets ([text](target)) outside code. */
function linksOf(markdown: string): string[] {
	const text = prose(markdown).join("\n").replace(/`[^`\n]*`/g, "``");
	return [...text.matchAll(/\]\(([^)\s]+)\)/g)]
		.map((match) => match[1])
		.filter((target) => !/^[a-z][a-z0-9+.-]*:/i.test(target));
}

test("AGENT.md stays under 32 KiB, so tools that cap instruction files read all of it", () => {
	expect(Buffer.byteLength(read("AGENT.md"), "utf8")).toBeLessThan(32 * 1024);
});

test("AGENT.md's index lists every topic file under docs/agent/, and nothing else there", () => {
	expect(topics.length).toBeGreaterThan(0);
	const indexed = new Set(
		linksOf(read("AGENT.md"))
			.map((target) => target.split("#")[0])
			.filter((target) => target.startsWith("docs/agent/")),
	);
	expect([...indexed].sort()).toEqual(topics);
});

test("each topic file points back to AGENT.md", () => {
	for (const topic of topics) expect(linksOf(read(topic))).toContain("../../AGENT.md");
});

/** What the READMEs link to for the whole list of features, and for installing and settings. */
const pages = ["docs/features.md", "docs/features-id.md", "docs/setup.md", "docs/setup-id.md"];

test("links in the guide, its topic files, AGENTS.md, the READMEs and their pages lead to a file and heading that exist", () => {
	const broken: string[] = [];
	for (const file of ["AGENT.md", "AGENTS.md", "README.md", "README.en.md", ...pages, ...topics]) {
		for (const target of linksOf(read(file))) {
			const [pathPart, anchor] = target.split("#");
			const resolved = pathPart
				? path.resolve(path.dirname(path.join(repository, file)), decodeURIComponent(pathPart))
				: path.join(repository, file);
			if (!existsSync(resolved)) {
				broken.push(`${file}: ${target} (no such file)`);
				continue;
			}
			if (!anchor || !resolved.endsWith(".md") || statSync(resolved).isDirectory()) continue;
			if (!anchorsOf(readFileSync(resolved, "utf8")).has(anchor)) broken.push(`${file}: ${target} (no such heading)`);
		}
	}
	expect(broken).toEqual([]);
});
