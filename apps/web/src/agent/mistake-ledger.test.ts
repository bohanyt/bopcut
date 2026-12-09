import { expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";

// docs/mistake-ledger.md: each editing mistake the tools catch names the test that keeps it fixed.
const repository = path.resolve(import.meta.dir, "../../../..");
const ledger = readFileSync(path.join(repository, "docs", "mistake-ledger.md"), "utf8");
const row = /^\| (L\d{3}) \| (.+?) \| (#\d+(?:, #\d+)*) \| `([^`]+)` › (.+?) \|$/;
const entries = ledger.split(/\r?\n/).filter((line) => /^\| L\d/.test(line)).map((line) => {
	const match = line.match(row);
	if (!match) throw new Error(`A ledger row is not "| ID | Mistake | Fixed in | \`file\` › test name |": ${line}`);
	const [, id, mistake, fixedIn, file, name] = match;
	return { id, mistake, fixedIn, file, name };
});

test("the ledger has entries, each with its own ID, in rising order", () => {
	expect(entries.length).toBeGreaterThan(0);
	const ids = entries.map(({ id }) => Number(id.slice(1)));
	expect(ids.every((id, i) => i === 0 || id > ids[i - 1])).toBe(true);
});

test.each(entries.map((entry) => [entry.id, entry] as const))("%s is still checked by its test", (_id, { file, name }) => {
	const source = path.join(repository, file);
	expect(existsSync(source)).toBe(true);
	expect(readFileSync(source, "utf8")).toContain(`"${name}"`);
});
