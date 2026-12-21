import { afterAll, afterEach, beforeAll, describe, expect, test } from "bun:test";
import { Window } from "happy-dom";
import { act } from "react";
import type { Root } from "react-dom/client";
import { LocaleProvider } from "@/i18n/provider";
import { googleImagesUrl, WebImageSearch } from "./web-image-search";

describe("a Google Images search", () => {
	test("has the words and the chosen filters, in a fixed order", () => {
		const url = new URL(googleImagesUrl("  vine boom  ", ["gif", "highRes"]));
		expect(url.origin + url.pathname).toBe("https://www.google.com/search");
		expect(url.searchParams.get("q")).toBe("vine boom");
		expect(url.searchParams.get("udm")).toBe("2");
		expect(url.searchParams.get("tbs")).toBe("isz:l,itp:animated");
		expect(new URL(googleImagesUrl("logo", ["transparent"])).searchParams.get("tbs")).toBe("ic:trans");
		expect(new URL(googleImagesUrl("logo", [])).searchParams.has("tbs")).toBe(false);
	});
});

const dom = new Window({ url: "http://localhost:3000/" });
const opened: string[] = [];
(dom as unknown as { open: (url: string) => null }).open = (url: string) => { opened.push(url); return null; };
const globals = {
	window: dom,
	document: dom.document,
	navigator: dom.navigator,
	localStorage: dom.localStorage,
	Node: dom.Node,
	HTMLElement: dom.HTMLElement,
	HTMLInputElement: dom.HTMLInputElement,
	IS_REACT_ACT_ENVIRONMENT: true,
};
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

async function render() {
	const { createRoot } = await import("react-dom/client");
	root = createRoot(dom.document.body.appendChild(dom.document.createElement("div")) as never);
	await act(async () => { root?.render(<LocaleProvider initialLocale="en"><WebImageSearch /></LocaleProvider>); });
}
const filter = (key: string) => dom.document.querySelector(`[data-web-filter="${key}"]`) as unknown as HTMLButtonElement;
async function type(words: string) {
	const input = dom.document.querySelector("input[type=search]") as unknown as HTMLInputElement;
	await act(async () => {
		Object.getOwnPropertyDescriptor(dom.HTMLInputElement.prototype, "value")!.set!.call(input, words);
		input.dispatchEvent(new dom.Event("input", { bubbles: true }) as never);
	});
}
const pressed = () => [...dom.document.querySelectorAll("[data-web-filter]")].filter((item) => item.getAttribute("data-state") === "on").map((item) => item.getAttribute("data-web-filter"));

describe("the search in the Media tab", () => {
	test("toggle filters, type, Enter: Google Images opens with them; the filters are kept for next time", async () => {
		await render();
		// One line until there are words; then the filters show under it.
		expect(dom.document.querySelectorAll("[data-web-filter]")).toHaveLength(0);
		await type("kucing");
		expect(pressed()).toEqual(["highRes"]);
		await act(async () => { filter("gif").click(); });
		await act(async () => { filter("highRes").click(); });
		expect(pressed()).toEqual(["gif"]);
		await type("kucing joget");
		const form = dom.document.querySelector("form") as unknown as HTMLFormElement;
		await act(async () => { form.dispatchEvent(new dom.Event("submit", { bubbles: true, cancelable: true }) as never); });
		expect(opened).toHaveLength(1);
		const url = new URL(opened[0]);
		expect(url.searchParams.get("q")).toBe("kucing joget");
		expect(url.searchParams.get("tbs")).toBe("itp:animated");

		await act(async () => { root?.unmount(); });
		root = null;
		await render();
		await type("kucing");
		expect(pressed()).toEqual(["gif"]);
	});

	test("nothing opens without words", async () => {
		opened.length = 0;
		await render();
		const form = dom.document.querySelector("form") as unknown as HTMLFormElement;
		await act(async () => { form.dispatchEvent(new dom.Event("submit", { bubbles: true, cancelable: true }) as never); });
		expect(opened).toEqual([]);
	});
});
