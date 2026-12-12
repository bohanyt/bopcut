import { afterAll, beforeAll, describe, expect, mock, spyOn, test } from "bun:test";
import { Window } from "happy-dom";

mock.module("@/services/renderer/compositor/wasm-compositor", () => ({ wasmCompositor: {} }));
const { ExportStalled, guardBlockStalls, guardStall, pageKeepsRunningHidden, STALLED_RELEASE_MS } = await import("./stall");
const { getExportFailure } = await import("./failure");
const { getExportErrorMessage } = await import("@/i18n/export-messages");
const { createTranslator } = await import("@/i18n/translate");

const dom = new Window();
let visibility: "visible" | "hidden" = "visible";
Object.defineProperty(dom.document, "visibilityState", { configurable: true, get: () => visibility });
const original = Object.getOwnPropertyDescriptor(globalThis, "document");
/** The page going into the background or showing again, as the browser says it. */
const show = (next: "visible" | "hidden") => {
	visibility = next;
	dom.document.dispatchEvent(new dom.Event("visibilitychange"));
};
/** A step that never settles, guarded for `ms`: the error it ends with. */
const stall = (ms = 30) => guardStall(new Promise<never>(() => {}), ms, ({ background }) => new ExportStalled("rendering", ms, { index: 2, seconds: 0.07 }, background))
	.then(() => { throw new Error("settled"); }, (error: unknown) => error as InstanceType<typeof ExportStalled>);

beforeAll(() => {
	Object.defineProperty(globalThis, "document", { configurable: true, writable: true, value: dom.document });
});
afterAll(async () => {
	if (original) Object.defineProperty(globalThis, "document", original);
	else delete (globalThis as { document?: unknown }).document;
	await dom.close();
});

describe("an export step that stops moving (#1444)", () => {
	test("with the page shown throughout, it stalled, and the clips there are worth a look", async () => {
		show("visible");
		const error = await stall();
		expect(error.background).toBe(false);
		expect(error.message).toStartWith("The export stalled at frame 3");
		expect(getExportFailure(error).issue).toBeUndefined();
	});

	test("with the page in the background for most of the wait, it paused there", async () => {
		show("visible");
		const waiting = stall(60);
		show("hidden");
		const error = await waiting;
		show("visible");
		expect(error.background).toBe(true);
		expect(error.message).toStartWith("The export paused at frame 3 (0.07 s) while this page was in the background");
		const result = getExportFailure(error);
		expect(result.issue).toEqual({ kind: "pausedInBackground" });
		expect(getExportErrorMessage(result, createTranslator("en"))).toStartWith("The export paused while this page was in the background");
		expect(getExportErrorMessage(result, createTranslator("id"))).toStartWith("Ekspor terjeda karena halaman ini sempat berada di latar belakang");
	});

	test("hidden for most of the wait and shown again before it ran out, it still paused there", async () => {
		show("visible");
		const waiting = stall(60);
		show("hidden");
		await new Promise((resolve) => setTimeout(resolve, 45));
		show("visible");
		expect((await waiting).background).toBe(true);
	});

	test("a quick look at another app while a step is stuck does not count", async () => {
		show("visible");
		const waiting = stall(60);
		show("hidden");
		show("visible");
		expect((await waiting).background).toBe(false);
	});

	test("a step that started with the page hidden counts the time it stayed hidden", async () => {
		show("hidden");
		expect((await stall()).background).toBe(true);
		show("hidden");
		const shownAtOnce = stall(60);
		show("visible");
		expect((await shownAtOnce).background).toBe(false);
	});

	test("the page in the background before the step started does not count", async () => {
		show("hidden");
		await new Promise((resolve) => setTimeout(resolve, 60));
		show("visible");
		expect((await stall()).background).toBe(false);
	});

	test("one visibility listener for the page, however many steps are guarded", async () => {
		const page = new Window();
		const listen = spyOn(page.document, "addEventListener");
		Object.defineProperty(globalThis, "document", { configurable: true, writable: true, value: page.document });
		try {
			for (let i = 0; i < 3; i++) await guardStall(Promise.resolve(i), 30, () => new ExportStalled("rendering", 30));
			expect(listen.mock.calls.filter(([type]) => type === "visibilitychange")).toHaveLength(1);
		} finally {
			Object.defineProperty(globalThis, "document", { configurable: true, writable: true, value: dom.document });
			await page.close();
		}
	});

	test("on a page that keeps running hidden (the hidden render page), a stall is never put down to the background", async () => {
		pageKeepsRunningHidden();
		try {
			show("hidden");
			const error = await stall();
			show("visible");
			expect(error.background).toBe(false);
		} finally {
			pageKeepsRunningHidden(false);
		}
	});
});

describe("a mix of the timeline's sound", () => {
	test("its blocks pass through, and closing it closes the mix", async () => {
		let closed = false;
		async function* mix() {
			try {
				yield 1;
				yield 2;
				yield 3;
			} finally {
				closed = true;
			}
		}
		const blocks = guardBlockStalls(mix(), "mixing audio", 50);
		expect((await blocks.next()).value).toBe(1);
		expect((await blocks.next()).value).toBe(2);
		await blocks.return();
		expect(closed).toBe(true);
	});

	test("a block that never comes fails as stalled mixing, and closing it does not wait for that block for good", async () => {
		async function* mix() {
			yield 1;
			await new Promise<never>(() => {});
		}
		const blocks = guardBlockStalls(mix(), "mixing audio", 30);
		expect((await blocks.next()).value).toBe(1);
		const started = performance.now();
		const error = await blocks.next().then(() => null, (failure: unknown) => failure as InstanceType<typeof ExportStalled>);
		expect(error).toBeInstanceOf(ExportStalled);
		expect(error?.stage).toBe("mixing audio");
		// The stalled mix is let go of after a short wait, not held on to.
		expect(performance.now() - started).toBeLessThan(30 + STALLED_RELEASE_MS + 500);
		expect(await blocks.next()).toEqual({ done: true, value: undefined });
	});
});
