import { expect, test } from "bun:test";
import { readFile } from "node:fs/promises";
import path from "node:path";

const web = path.resolve(import.meta.dir, "../..");

// The browser carries one language. This runs in a fresh process, where nothing has loaded Indonesian
// (the test preload adds it for every other test, as the server does).
test("Indonesian texts load only when asked, and a page in Indonesian renders once they have", () => {
	const script = `
		import { createElement } from "react";
		import { prerender } from "react-dom/static";
		import { createTranslator, hasDictionary } from "@/i18n/translate";
		import { LocaleProvider, useI18n } from "@/i18n/provider";
		const t = createTranslator("id");
		const before = { loaded: hasDictionary("id"), compound: t("properties.compound"), copy: t("export.copy") };
		const Probe = () => useI18n().t("export.copy");
		const { prelude } = await prerender(createElement(LocaleProvider, { initialLocale: "id" }, createElement(Probe)));
		const html = await new Response(prelude).text();
		console.log(JSON.stringify({ before, html, after: t("export.copy"), loaded: hasDictionary("id") }));
	`;
	const run = Bun.spawnSync([process.execPath, "-e", script], { cwd: web, env: process.env });
	expect(run.stderr.toString()).toBe("");
	expect(JSON.parse(run.stdout.toString())).toEqual({
		// Before: names numbered across both languages are there; everything else reads in English.
		before: { loaded: false, compound: "Klip gabungan", copy: "Copy" },
		// The provider waits for the texts before rendering, and then every translator has them.
		html: "Salin",
		after: "Salin",
		loaded: true,
	});
});

test("only the server imports the Indonesian texts directly", async () => {
	const importers: string[] = [];
	for await (const file of new Bun.Glob("src/**/*.{ts,tsx}").scan({ cwd: web })) {
		if (/\.test\.tsx?$/.test(file) || file.includes("__tests__")) continue;
		const source = await readFile(path.join(web, file), "utf8");
		const local = file.replaceAll("\\", "/").startsWith("src/i18n/") && /from ["']\.\/id["']/.test(source);
		if (local || /from ["']@\/i18n\/id["']/.test(source)) importers.push(file.replaceAll("\\", "/"));
	}
	expect(importers).toEqual(["src/i18n/server.ts"]);
});
