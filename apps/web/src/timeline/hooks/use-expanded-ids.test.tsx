import { afterAll, beforeAll, expect, test } from "bun:test";
import { Window } from "happy-dom";
import { act, StrictMode } from "react";
import { useExpandedIdsByTrack } from "./use-expanded-ids";

const dom = new Window();
const globals = { window: dom, document: dom.document, IS_REACT_ACT_ENVIRONMENT: true };
const originals = Object.keys(globals).map((key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)] as const);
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

type Tracks = { id: string; elements: { id: string }[] }[];
const tracksOf = (clips: Record<string, string[]>): Tracks => Object.entries(clips).map(([id, ids]) => ({ id, elements: ids.map((clip) => ({ id: clip })) }));

test("the timeline's open lanes keep each row's set across edits in a real render, StrictMode included (#1479)", async () => {
	const seen: Map<string, ReadonlySet<string>>[] = [];
	function Rows({ tracks, open }: { tracks: Tracks; open: ReadonlySet<string> }) {
		seen.push(useExpandedIdsByTrack({ tracks, expandedElementIds: open }));
		return null;
	}
	const { createRoot } = await import("react-dom/client");
	const container = dom.document.createElement("div");
	dom.document.body.appendChild(container);
	const root = createRoot(container as unknown as Element);
	const show = ({ tracks, open }: { tracks: Tracks; open: ReadonlySet<string> }) => act(async () => { root.render(<StrictMode><Rows tracks={tracks} open={open} /></StrictMode>); });
	const last = () => seen.at(-1)!;
	try {
		// A lane already open on the first render.
		const open = new Set(["a1"]);
		await show({ tracks: tracksOf({ a: ["a1", "a2"], b: ["b1"] }), open });
		const first = last();
		expect([...first.get("a")!]).toEqual(["a1"]);
		// An edit: new tracks, the same open lanes. Both rows keep their sets.
		const edited = tracksOf({ a: ["a2", "a1"], b: ["b1", "b2"] });
		await show({ tracks: edited, open });
		expect(last().get("a")).toBe(first.get("a")!);
		expect(last().get("b")).toBe(first.get("b")!);
		// A lane opens on row b (the tracks unchanged): only row b gets a new set.
		const more = new Set(["a1", "b2"]);
		await show({ tracks: edited, open: more });
		expect(last().get("a")).toBe(first.get("a")!);
		const opened = last().get("b")!;
		expect([...opened]).toEqual(["b2"]);
		// The next edit keeps that new set too: each render starts from the last one kept.
		await show({ tracks: tracksOf({ a: ["a1", "a2"], b: ["b2", "b1"] }), open: more });
		expect(last().get("b")).toBe(opened);
	} finally {
		await act(async () => { root.unmount(); });
	}
});
