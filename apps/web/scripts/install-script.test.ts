import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const read = (file: string) => readFileSync(fileURLToPath(new URL(`../../../${file}`, import.meta.url)), "utf8");

test("an install, the package files and CI use the same Bun", () => {
	const [, version] = /\$bunVersion = "([\d.]+)"/.exec(read("script/install.ps1")) ?? [];
	expect(version).toMatch(/^\d+\.\d+\.\d+$/);
	for (const file of ["package.json", "apps/web/package.json"]) expect(JSON.parse(read(file)).packageManager).toBe(`bun@${version}`);
	for (const file of ["bun-ci", "editor-builds"]) {
		const used = [...read(`.github/workflows/${file}.yml`).matchAll(/bun-version: (\S+)/g)].map(([, found]) => found);
		expect(new Set(used)).toEqual(new Set([version]));
	}
});

test("the shortcut and tools.cmd find the same downloaded tools", () => {
	const tools = (file: string) => read(file).split(/\r?\n/).filter((line) => line.startsWith("if "));
	expect(tools("script/tools.cmd").length).toBeGreaterThan(4);
	expect(tools("script/tools.cmd")).toEqual(tools("script/bopcut.cmd"));
});

test("the installer takes the newest ready version from where CI publishes it", () => {
	expect(read("script/install.ps1")).toContain("/releases/download/editor-builds/newest.txt");
	expect(read(".github/workflows/editor-builds.yml")).toContain("gh release upload editor-builds newest.txt");
});
