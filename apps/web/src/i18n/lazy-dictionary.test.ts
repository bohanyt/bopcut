import { expect, test } from "bun:test";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { switchLanguage } from "./switch-language";
import type { Locale } from "./locale";
import { createLocaleSwitch } from "./translate";

const web = path.resolve(import.meta.dir, "../..");

/**
 * Runs a script in a fresh process, where nothing has loaded Indonesian yet (with the test preload
 * that sets up the timeline's WebAssembly, not the one adding Indonesian); returns what it printed as JSON.
 */
function runFresh(script: string): { output: unknown; stderr: string } {
	const run = Bun.spawnSync([process.execPath, "--preload", "./test-wasm-setup.js", "-e", script], { cwd: web, env: process.env, timeout: 30_000 });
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
		import { getNextCompoundName } from "@/timeline/compound";
		const t = createTranslator("id");
		// Compound clips are numbered across both languages' names, also before the Indonesian texts load.
		const compound = getNextCompoundName({ scenes: [{ kind: "compound", name: "Klip gabungan 4" }] });
		const before = { loaded: hasDictionary("id"), compound, idName: t("properties.compound"), copy: t("export.copy") };
		const Probe = () => useI18n().t("export.copy");
		const { prelude } = await prerender(createElement(LocaleProvider, { initialLocale: "id" }, createElement(Probe)));
		const html = await new Response(prelude).text();
		console.log(JSON.stringify({ before, html, after: t("export.copy"), loaded: hasDictionary("id") }));
	`;
	const { output, stderr } = runFresh(script);
	expect(stderr).toBe("");
	expect(output).toEqual({
		// Before, every text reads in English.
		before: { loaded: false, compound: "Compound clip 5", idName: "Compound clip", copy: "Copy" },
		// The provider waits for the texts before rendering, and then every translator has them.
		html: "Salin",
		after: "Salin",
		loaded: true,
	});
});

// The provider skipped its use() once the texts were there, and React, going on where it had stopped, then read its
// later hooks wrong: it threw (its error 467) and built the whole page again in the browser.
test("a page in Indonesian keeps what the server rendered when its texts arrive as React starts", () => {
	const script = `
		Bun.plugin({
			name: "texts that arrive when asked",
			setup(build) {
				build.onLoad({ filter: /[\\\\/]i18n[\\\\/]id\\.ts$/ }, () => ({ loader: "ts", contents: 'await globalThis.arrived; export const id = { "export.copy": "Salin" };' }));
			},
		});
		let arrive;
		globalThis.arrived = new Promise((resolve) => { arrive = resolve; });
		const { Window } = await import("happy-dom");
		const dom = new Window({ url: "http://localhost" });
		Object.assign(globalThis, { window: dom, document: dom.document, Node: dom.Node, Element: dom.Element, HTMLElement: dom.HTMLElement, HTMLIFrameElement: dom.HTMLIFrameElement });
		const { createElement, startTransition, useEffect } = await import("react");
		const { hydrateRoot } = await import("react-dom/client");
		const { LocaleProvider, useI18n } = await import("@/i18n/provider");
		dom.document.body.innerHTML = "<div id=root><p>Salin</p></div>";
		const root = dom.document.getElementById("root"), served = root.querySelector("p"), errors = [];
		let shown;
		const ready = new Promise((resolve) => { shown = resolve; });
		const Probe = () => { const text = useI18n().t("export.copy"); useEffect(() => { shown(text); }, [text]); return createElement("p", null, text); };
		const Page = () => { setTimeout(arrive, 0); return createElement(LocaleProvider, { initialLocale: "id" }, createElement(Probe)); };
		const onError = (error) => { errors.push(String(error?.message ?? error)); };
		// In a transition, as Next does.
		startTransition(() => { hydrateRoot(root, createElement(Page), { onRecoverableError: onError, onUncaughtError: onError }); });
		const text = await Promise.race([ready, new Promise((resolve) => setTimeout(() => resolve("nothing"), 5000))]);
		console.log(JSON.stringify({ text, kept: root.querySelector("p") === served, errors }));
		process.exit(0);
	`;
	const { output, stderr } = runFresh(script);
	expect(output).toEqual({ text: "Salin", kept: true, errors: [] });
	expect(stderr).toBe("");
});

test("only the server imports the Indonesian texts, and translate.ts loads them on demand", async () => {
	const importers: string[] = [];
	for await (const file of new Bun.Glob("src/**/*.{ts,tsx}").scan({ cwd: web })) {
		if (/\.test\.tsx?$/.test(file) || file.includes("__tests__")) continue;
		const source = await readFile(path.join(web, file), "utf8");
		// Static ("from") and dynamic ("import(") imports.
		const local = file.replaceAll("\\", "/").startsWith("src/i18n/") && /(?:from |import\()["']\.\/id["']/.test(source);
		if (local || /(?:from |import\()["']@\/i18n\/id["']/.test(source)) importers.push(file.replaceAll("\\", "/"));
	}
	// The server statically; translate.ts on demand (loadDictionary).
	expect(importers.sort()).toEqual(["src/i18n/server.ts", "src/i18n/translate.ts"]);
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

test("after a failed load, the server renders in English for a while, then tries again", () => {
	// Every load fails: whether a runtime retries a module that failed once differs (Bun versions do),
	// so this counts the attempts. A load that succeeds renders as in the first test.
	const script = `
		let loads = 0;
		Bun.plugin({
			name: "offline-counted",
			setup(build) {
				build.onLoad({ filter: /[\\\\/]i18n[\\\\/]id\\.ts$/ }, () => {
					loads++;
					throw new Error("offline");
				});
			},
		});
		const { createElement } = await import("react");
		const { prerender } = await import("react-dom/static");
		const { LocaleProvider, useI18n } = await import("@/i18n/provider");
		const { SERVER_RETRY_FAILED_DICTIONARY_MS } = await import("@/i18n/translate");
		const Probe = () => useI18n().t("export.copy");
		const render = async () => {
			const { prelude } = await prerender(createElement(LocaleProvider, { initialLocale: "id" }, createElement(Probe)));
			return new Response(prelude).text();
		};
		const first = await render();
		const soon = await render();
		const loadsSoon = loads;
		const now = Date.now;
		Date.now = () => now() + SERVER_RETRY_FAILED_DICTIONARY_MS;
		const later = await render();
		console.log(JSON.stringify({ first, soon, loadsSoon, later, loads }));
	`;
	const { output } = runFresh(script);
	// Soon after the failure no page waits on another load; once the time is up, the next page tries again.
	expect(output).toEqual({ first: "Copy", soon: "Copy", loadsSoon: 1, later: "Copy", loads: 2 });
});

test("in a browser tab, a failed load holds until the person asks again: no retry as time passes", () => {
	const script = `${OFFLINE}
		globalThis.document = {};
		const { SERVER_RETRY_FAILED_DICTIONARY_MS, dictionaryFailed, loadDictionary } = await import("@/i18n/translate");
		const loaded = await loadDictionary("id");
		const later = Date.now() + 10 * SERVER_RETRY_FAILED_DICTIONARY_MS;
		console.log(JSON.stringify({ loaded, failedLater: dictionaryFailed("id", later) }));
	`;
	expect(runFresh(script).output).toEqual({ loaded: false, failedLater: true });
});

test("a switch to a language whose texts cannot load keeps the page as it is and says so", () => {
	const script = `${OFFLINE}
		const { Window } = await import("happy-dom");
		const win = new Window({ url: "http://localhost:3000/" });
		Object.assign(globalThis, { window: win, document: win.document, IS_REACT_ACT_ENVIRONMENT: true });
		document.documentElement.lang = "en";
		const React = await import("react");
		const { createRoot } = await import("react-dom/client");
		const { toast } = await import("sonner");
		const messages = [];
		toast.error = (message) => void messages.push(String(message));
		const { LocaleProvider, useI18n } = await import("@/i18n/provider");
		let i18n;
		const Probe = () => {
			i18n = useI18n();
			return i18n.t("export.copy");
		};
		const host = document.body.appendChild(document.createElement("div"));
		const root = createRoot(host);
		await React.act(async () => root.render(React.createElement(LocaleProvider, { initialLocale: "en" }, React.createElement(Probe))));
		let switched;
		await React.act(async () => {
			switched = await i18n.setLocale("id");
		});
		console.log(JSON.stringify({ switched, text: host.textContent, locale: i18n.locale, lang: document.documentElement.lang, cookie: document.cookie, messages }));
		await React.act(async () => root.unmount());
		await win.happyDOM.close();
	`;
	const { output, stderr } = runFresh(script);
	expect(output).toEqual({
		switched: false,
		text: "Copy",
		locale: "en",
		lang: "en",
		cookie: "",
		messages: ["Bahasa Indonesia could not be loaded. Check the connection and try again."],
	});
	expect(stderr).toContain("The id texts could not be loaded");
});

test("a picked language refreshes the server's texts only once the switch applied", async () => {
	const asked: Locale[] = [];
	let answer = deferred();
	const setLocale = (locale: Locale) => {
		asked.push(locale);
		return answer.promise;
	};
	let refreshed = 0;
	const refresh = () => void refreshed++;

	const picking = switchLanguage("id", { setLocale, refresh });
	await Promise.resolve();
	expect([asked, refreshed]).toEqual([["id"], 0]);
	answer.resolve(true);
	await picking;
	expect(refreshed).toBe(1);

	// Not changed (failed, a later pick won, or the language shown was picked): no refresh.
	answer = deferred();
	const failing = switchLanguage("id", { setLocale, refresh });
	answer.resolve(false);
	await failing;
	expect(refreshed).toBe(1);

	// The language shown is asked too, as it cancels a switch still loading; not a language is not asked.
	answer = deferred();
	answer.resolve(false);
	await switchLanguage("en", { setLocale, refresh });
	await switchLanguage("fr", { setLocale, refresh });
	expect(asked).toEqual(["id", "id", "en"]);
});
