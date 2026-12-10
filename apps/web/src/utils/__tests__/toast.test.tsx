import { afterAll, beforeAll, expect, test } from "bun:test";
import { Window } from "happy-dom";
import { act } from "react";
import type { Root } from "react-dom/client";

const dom = new Window();
const globals = { window: dom, document: dom.document, navigator: dom.navigator, HTMLElement: dom.HTMLElement, IS_REACT_ACT_ENVIRONMENT: true };
const originals = Object.keys(globals).map((key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)] as const);
let root: Root | null = null;

beforeAll(() => {
	for (const [key, value] of Object.entries(globals)) Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
});
afterAll(async () => {
	if (root) await act(async () => { root?.unmount(); });
	await dom.close();
	for (const [key, descriptor] of originals) {
		if (descriptor) Object.defineProperty(globalThis, key, descriptor);
		else Reflect.deleteProperty(globalThis, key);
	}
});

const wait = (ms: number) => act(() => new Promise<void>((resolve) => setTimeout(resolve, ms)));

test("a loading toast closed in the task that showed it goes away (sonner alone would keep it)", async () => {
	const { Toaster, toast } = await import("sonner");
	const { dismissToast } = await import("@/utils/toast");
	const { createRoot } = await import("react-dom/client");
	root = createRoot(dom.document.body.appendChild(dom.document.createElement("div")) as never);
	await act(async () => { root?.render(<Toaster />); });
	const shown = () => [...dom.document.querySelectorAll("[data-sonner-toast]")]
		.filter((node) => node.getAttribute("data-removed") !== "true");
	const find = (words: string) => shown().find((node) => node.textContent?.includes(words));

	// What a quick refusal or a load's last progress step did: show, then dismiss in the same task.
	// This control shows sonner's own behaviour (1.7.4): if a sonner update fixes it, this line fails and
	// the helper may no longer be needed.
	await act(async () => {
		toast.loading("Plain dismiss", { id: "plain" });
		toast.dismiss("plain");
	});
	await wait(400);
	expect(find("Plain dismiss")).toBeDefined();

	await act(async () => {
		toast.loading("Helper dismiss", { id: "helper" });
		dismissToast("helper");
	});
	await wait(400);
	expect(find("Helper dismiss")).toBeUndefined();

	// Replacing the loading toast by its id (as the face follow does with its result) leaves no loading toast either.
	await act(async () => {
		toast.loading("Following", { id: "follow" });
		toast.error("Click on the face", { id: "follow" });
	});
	await wait(100);
	expect(find("Following")).toBeUndefined();
	expect(find("Click on the face")?.getAttribute("data-type")).toBe("error");

	// Close every toast while the page is still here, so none of sonner's timers runs after the test.
	await act(async () => { toast.dismiss(); });
	await wait(400);
	expect(shown()).toEqual([]);
});
