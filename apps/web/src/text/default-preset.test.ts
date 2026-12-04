import { afterEach, beforeEach, expect, spyOn, test } from "bun:test";
import { buildTextElement } from "@/timeline/element-utils";
import {
	getDefaultTextPreset,
	loadDefaultTextPreset,
	noteSavedTextPreset,
	prepareDefaultTextPreset,
	refreshDefaultTextPreset,
	resetDefaultTextPreset,
	setDefaultTextPreset,
	withDefaultTextStyle,
} from "./default-preset";

const restore: Array<() => void> = [];
// Other test files can have read it.
beforeEach(() => resetDefaultTextPreset());
afterEach(() => {
	for (const undo of restore.splice(0)) undo();
	resetDefaultTextPreset();
});
function answer(...responses: Array<() => Response>) {
	const calls: Array<{ url: string; init?: RequestInit }> = [];
	const spy = spyOn(globalThis, "fetch").mockImplementation((async (url: string, init?: RequestInit) => {
		calls.push({ url, init });
		return (responses.shift() ?? (() => Response.json({ preset: null })))();
	}) as never);
	restore.push(() => spy.mockRestore());
	return calls;
}
const mine = { name: "Mine", style: { fontSize: 9, color: "#ffcc00" } };
const text = () => buildTextElement({ raw: { name: "Title", params: { content: "Hello", "transform.positionX": 40 } }, startTime: 0 as never });

test("new text takes the default preset's style and keeps its own words and place", async () => {
	expect(withDefaultTextStyle(text()).params.fontSize).toBe(text().params.fontSize);
	const calls = answer(() => Response.json({ preset: mine }));
	// Two readers at once read once; later readers use what was read.
	const [first, second] = await Promise.all([loadDefaultTextPreset(), loadDefaultTextPreset()]);
	await loadDefaultTextPreset();
	expect([calls.length, first?.name, second?.name]).toEqual([1, "Mine", "Mine"]);
	const styled = withDefaultTextStyle(text());
	expect([styled.params.fontSize, styled.params.color, styled.params.content, styled.params["transform.positionX"]]).toEqual([9, "#ffcc00", "Hello", 40]);
});

test("a failed read counts as none and is tried again; setting and saving here keep it current", async () => {
	const calls = answer(
		() => new Response("down", { status: 500 }),
		() => Response.json({ preset: null }),
		() => Response.json({ preset: mine }),
	);
	expect(await loadDefaultTextPreset()).toBeNull();
	expect(await loadDefaultTextPreset()).toBeNull();
	expect(calls.length).toBe(2);
	await setDefaultTextPreset("Mine");
	expect([calls[2].init?.method, calls[2].init?.body, getDefaultTextPreset()?.name]).toEqual(["PUT", JSON.stringify({ name: "Mine" }), "Mine"]);
	noteSavedTextPreset({ name: "Other", style: { fontSize: 3 } });
	noteSavedTextPreset({ name: "Mine", style: { fontSize: 14 } });
	expect(getDefaultTextPreset()?.style.fontSize).toBe(14);
	// Known now: no read again.
	await loadDefaultTextPreset();
	expect(calls.length).toBe(3);
});

test("a default changed elsewhere is read again when text is added, without a reload (#1167)", async () => {
	const other = { name: "Other", style: { fontSize: 5, color: "#00aaaa" } };
	const calls = answer(
		() => Response.json({ preset: mine }),
		() => Response.json({ preset: other }),
		() => new Response("down", { status: 500 }),
		() => Response.json({ preset: null }),
	);
	expect((await loadDefaultTextPreset())?.name).toBe("Mine");
	// Changed elsewhere (the agent API, the file, another tab). What only shows it keeps the one read...
	expect((await loadDefaultTextPreset())?.name).toBe("Mine");
	expect(calls.length).toBe(1);
	// ...text added from the panel reads it again and takes it.
	expect((await prepareDefaultTextPreset())?.name).toBe("Other");
	expect(withDefaultTextStyle(text()).params.color).toBe("#00aaaa");
	// A failed read keeps the last one; none set elsewhere makes new text plain again.
	expect((await refreshDefaultTextPreset())?.name).toBe("Other");
	expect(await refreshDefaultTextPreset()).toBeNull();
	expect(withDefaultTextStyle(text()).params.color).toBe(text().params.color);
	expect(calls.length).toBe(4);
});

test("a read that answers after a change made here does not undo it", async () => {
	let release = () => {};
	const late = new Promise<void>((resolve) => { release = resolve; });
	// The change's answer; the read's answer (from before the change) arrives last.
	answer(() => Response.json({ preset: mine }));
	const spy = globalThis.fetch as unknown as { mockImplementationOnce: (f: unknown) => void };
	spy.mockImplementationOnce(async () => {
		await late;
		return Response.json({ preset: null });
	});
	const reading = loadDefaultTextPreset();
	await setDefaultTextPreset("Mine");
	release();
	expect((await reading)?.name).toBe("Mine");
	expect(getDefaultTextPreset()?.name).toBe("Mine");
});

test("a read that fails after a change made here still answers with that change", async () => {
	let release = () => {};
	const late = new Promise<void>((resolve) => { release = resolve; });
	answer(() => Response.json({ preset: mine }));
	const spy = globalThis.fetch as unknown as { mockImplementationOnce: (f: unknown) => void };
	spy.mockImplementationOnce(async () => {
		await late;
		return new Response("down", { status: 500 });
	});
	// An Add click waits on this read while the default is set.
	const reading = loadDefaultTextPreset();
	await setDefaultTextPreset("Mine");
	release();
	expect((await reading)?.name).toBe("Mine");
});

test("a refused change says why and keeps the default", async () => {
	answer(() => Response.json({ preset: mine }), () => Response.json({ error: "No preset named “Gone”" }, { status: 404 }));
	await loadDefaultTextPreset();
	await expect(setDefaultTextPreset("Gone")).rejects.toThrow("No preset named “Gone”");
	expect(getDefaultTextPreset()?.name).toBe("Mine");
});
