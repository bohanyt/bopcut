import { afterEach, beforeEach, expect, test } from "bun:test";
import { Window } from "happy-dom";
import { act, lazy } from "react";
import type { Root } from "react-dom/client";
import { LazyOverlay } from "./lazy-overlay";

let dom: Window;
let root: Root;
let host: HTMLElement;
const originals = new Map<string, PropertyDescriptor | undefined>();
const muted = { error: console.error, warn: console.warn };

beforeEach(async () => {
	dom = new Window();
	for (const [key, value] of Object.entries({ window: dom, document: dom.document, IS_REACT_ACT_ENVIRONMENT: true })) {
		originals.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
		Object.defineProperty(globalThis, key, { configurable: true, value });
	}
	host = document.body.appendChild(document.createElement("div"));
	root = (await import("react-dom/client")).createRoot(host);
});

afterEach(async () => {
	act(() => root.unmount());
	console.error = muted.error;
	console.warn = muted.warn;
	await dom.close();
	for (const [key, original] of originals) {
		if (original) Object.defineProperty(globalThis, key, original);
		else Reflect.deleteProperty(globalThis, key);
	}
	originals.clear();
});

/** Renders a preview with a guide drawing whose code loads from `load`, and lets the load settle. */
async function renderPreview(load: () => Promise<{ default: () => React.ReactNode }>) {
	const Drawing = lazy(load);
	await act(async () => {
		root.render(
			<div>
				<span>preview</span>
				<LazyOverlay>
					<Drawing />
				</LazyOverlay>
			</div>,
		);
	});
	await act(async () => {
		await new Promise((done) => setTimeout(done, 0));
	});
}

test("a guide drawing shows once its code loads", async () => {
	await renderPreview(async () => ({ default: () => <svg data-drawing="" /> }));
	expect(host.textContent).toBe("preview");
	expect(host.querySelector("[data-drawing]")).not.toBeNull();
});

test("a guide drawing whose code cannot load is left out, and the preview stays", async () => {
	const warnings: unknown[][] = [];
	console.error = () => {};
	console.warn = (...args: unknown[]) => warnings.push(args);
	await renderPreview(() => Promise.reject(new Error("chunk failed")));
	expect(host.innerHTML).toBe("<div><span>preview</span></div>");
	expect(warnings).toHaveLength(1);
	expect(String(warnings[0]?.[0])).toContain("could not be loaded");
});
