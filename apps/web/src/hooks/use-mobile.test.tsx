import { afterAll, beforeAll, expect, test } from "bun:test";
import { Window } from "happy-dom";
import { act } from "react";
import { PHONE_LAYOUT_QUERY } from "@/timeline/components/layout";
import { useIsMobile } from "./use-mobile";

const dom = new Window();
const globals = { window: dom, document: dom.document, navigator: dom.navigator, IS_REACT_ACT_ENVIRONMENT: true };
const originals = Object.keys(globals).map((key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)] as const);
beforeAll(() => {
	for (const [key, value] of Object.entries(globals)) Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
});
afterAll(async () => {
	await dom.close();
	for (const [key, descriptor] of originals) {
		if (descriptor) Object.defineProperty(globalThis, key, descriptor);
		else Reflect.deleteProperty(globalThis, key);
	}
});

test("the phone layout follows a rotation: sideways on a touch screen it stays a phone", async () => {
	// A phone: the query matches upright (narrow) and sideways (short touch screen); a desktop window does not.
	let matches = true;
	const listeners = new Set<() => void>();
	const queries: string[] = [];
	Object.defineProperty(dom, "matchMedia", {
		configurable: true,
		value: (media: string) => {
			queries.push(media);
			return {
				get matches() { return matches; },
				addEventListener: (_: string, listener: () => void) => listeners.add(listener),
				removeEventListener: (_: string, listener: () => void) => listeners.delete(listener),
			};
		},
	});
	const seen: boolean[] = [];
	function Probe() {
		seen.push(useIsMobile());
		return null;
	}
	const { createRoot } = await import("react-dom/client");
	const root = createRoot(dom.document.body.appendChild(dom.document.createElement("div")) as never);
	await act(async () => root.render(<Probe />));
	// From the first render: never the desktop layout first, then the phone one.
	expect(seen).toEqual([true]);
	expect(new Set(queries)).toEqual(new Set([PHONE_LAYOUT_QUERY]));
	await act(async () => { matches = false; for (const listener of listeners) listener(); });
	expect(seen.at(-1)).toBe(false);
	await act(async () => { matches = true; for (const listener of listeners) listener(); });
	expect(seen.at(-1)).toBe(true);
	await act(async () => root.unmount());
	expect(listeners.size).toBe(0);
});
