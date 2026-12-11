import { expect, test } from "bun:test";
import { readFile } from "node:fs/promises";
import path from "node:path";
import type { Locale } from "./locale";
import { createLocaleSwitch } from "./translate";

const web = path.resolve(import.meta.dir, "../..");

/** Runs a script in a fresh process, where nothing has loaded Indonesian yet; returns what it printed as JSON. */
function runFresh(script: string): { output: unknown; stderr: string } {
	const run = Bun.spawnSync([process.execPath, "-e", script], { cwd: web, env: process.env, timeout: 30_000 });
	return { output: JSON.parse(run.stdout.toString()), stderr: run.stderr.toString() };
}

/** Makes the Indonesian texts fail to load in that process, as when the browser is offline. */
const OFFLINE = `
	Bun.plugin({
		name: "offline",
		setup(build) {
			build.onLoad({ filter: /[\\\\/]i18n[\\\\/]id\\.ts$/ }, () => { throw new Error("offline"); });
		},
	});
`;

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
	const { output, stderr } = runFresh(script);
	expect(stderr).toBe("");
	expect(output).toEqual({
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

test("a page in Indonesian still renders, in English, when its texts cannot be loaded", () => {
	const script = `${OFFLINE}
		const { createElement } = await import("react");
		const { prerender } = await import("react-dom/static");
		const { LocaleProvider, useI18n } = await import("@/i18n/provider");
		const { dictionaryFailed, hasDictionary, loadDictionary } = await import("@/i18n/translate");
		const Probe = () => useI18n().t("export.copy");
		const { prelude } = await prerender(createElement(LocaleProvider, { initialLocale: "id" }, createElement(Probe)));
		const html = await new Response(prelude).text();
		const failed = dictionaryFailed("id");
		const again = await loadDictionary("id");
		console.log(JSON.stringify({ html, failed, again, loaded: hasDictionary("id") }));
	`;
	const { output, stderr } = runFresh(script);
	expect(output).toEqual({ html: "Copy", failed: true, again: false, loaded: false });
	// Each failed load (the page's, then the retry) says why in the console.
	expect(stderr.match(/The id texts could not be loaded/g)).toHaveLength(2);
});

test("the server module adds the Indonesian texts as it loads", () => {
	const script = `
		const { hasDictionary } = await import("@/i18n/translate");
		const before = hasDictionary("id");
		await import("@/i18n/server");
		console.log(JSON.stringify({ before, after: hasDictionary("id") }));
	`;
	const { output, stderr } = runFresh(script);
	expect(stderr).toBe("");
	expect(output).toEqual({ before: false, after: true });
});

test("an editor style's names are worked out again once the language's texts load", () => {
	const script = `
		const { createTranslator, loadDictionary } = await import("@/i18n/translate");
		const t = createTranslator("id", "premiere");
		const before = t("bookmark.delete");
		await loadDictionary("id");
		console.log(JSON.stringify({ before, after: t("bookmark.delete") }));
	`;
	const { output, stderr } = runFresh(script);
	expect(stderr).toBe("");
	// Before, the English text (Premiere's names apply to the Indonesian one); after, Premiere's Indonesian names.
	expect(output).toEqual({ before: "Delete bookmark", after: "Hapus marker" });
});

function deferred() {
	let resolve!: (loaded: boolean) => void;
	const promise = new Promise<boolean>((done) => (resolve = done));
	return { promise, resolve };
}

test("switching language waits for its texts, and of two quick switches the last one asked wins", async () => {
	const pending = new Map<Locale, ReturnType<typeof deferred>>();
	const load = (locale: Locale) => {
		const next = deferred();
		pending.set(locale, next);
		return next.promise;
	};
	const applied: Locale[] = [];
	const switchTo = createLocaleSwitch((locale) => applied.push(locale), load);

	const toIndonesian = switchTo("id");
	const toEnglish = switchTo("en");
	pending.get("en")?.resolve(true);
	expect(await toEnglish).toBe("switched");
	pending.get("id")?.resolve(true);
	// Indonesian loaded last, but English was asked after it.
	expect(await toIndonesian).toBe("superseded");
	expect(applied).toEqual(["en"]);

	const again = switchTo("id");
	expect(applied).toEqual(["en"]);
	pending.get("id")?.resolve(true);
	expect(await again).toBe("switched");
	expect(applied).toEqual(["en", "id"]);
});

test("a switch whose texts cannot be loaded leaves the language as it was", async () => {
	const applied: Locale[] = [];
	const switchTo = createLocaleSwitch((locale) => applied.push(locale), async () => false);
	expect(await switchTo("id")).toBe("failed");
	expect(applied).toEqual([]);
});
