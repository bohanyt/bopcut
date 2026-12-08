import { afterAll, afterEach, beforeAll, describe, expect, test } from "bun:test";
import { Window } from "happy-dom";
import { act } from "react";
import type { Root } from "react-dom/client";

const { LocaleProvider } = await import("@/i18n/provider");
const { FeedbackLink } = await import("./feedback-link");
const { feedbackUrl, PUBLIC_SITE } = await import("@/site/brand");

const dom = new Window({ url: "http://127.0.0.1:3000/editor/p" });
const globals = { window: dom, document: dom.document, navigator: dom.navigator, Node: dom.Node, HTMLElement: dom.HTMLElement, IS_REACT_ACT_ENVIRONMENT: true };
const originals = Object.keys(globals).map((key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)] as const);
let root: Root | null = null;

beforeAll(() => {
	for (const [key, value] of Object.entries(globals)) Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
});
afterAll(async () => {
	await dom.close();
	for (const [key, descriptor] of originals) {
		if (descriptor) Object.defineProperty(globalThis, key, descriptor);
		else delete (globalThis as Record<string, unknown>)[key];
	}
});
afterEach(async () => {
	if (root) await act(async () => { root?.unmount(); });
	root = null;
	dom.document.body.innerHTML = "";
});

async function render(locale: "en" | "id") {
	const { createRoot } = await import("react-dom/client");
	root = createRoot(dom.document.body.appendChild(dom.document.createElement("div")) as never);
	await act(async () => { root?.render(<LocaleProvider initialLocale={locale}><FeedbackLink /></LocaleProvider>); });
	return dom.document.querySelector("a")!;
}

describe("the feedback link", () => {
	test("says it came from the editor, with the build and the language, and nothing else", () => {
		const url = new URL(feedbackUrl({ locale: "id", version: "1d8a6406" }));
		expect(url.origin + url.pathname).toBe(PUBLIC_SITE.feedback);
		expect([...url.searchParams]).toEqual([["from", "app"], ["v", "1d8a6406"], ["lang", "id"]]);
		// Any other language opens the English page; an unknown build leaves the version out.
		expect(feedbackUrl({ locale: "en", version: "" })).toBe(`${PUBLIC_SITE.feedback}?from=app&lang=en`);
	});

	test("opens the page in a new tab, named in the editor's language", async () => {
		const english = await render("en");
		expect(english.getAttribute("target")).toBe("_blank");
		expect(english.getAttribute("rel")).toBe("noopener noreferrer");
		expect(english.getAttribute("aria-label")).toContain("Send feedback");
		expect(english.textContent).toBe("Feedback");
		expect(new URL(english.href).searchParams.get("lang")).toBe("en");
		await act(async () => { root?.unmount(); });
		root = null;
		const indonesian = await render("id");
		expect(indonesian.textContent).toBe("Masukan");
		expect(new URL(indonesian.href).searchParams.get("lang")).toBe("id");
	});
});
