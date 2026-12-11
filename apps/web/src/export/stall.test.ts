import { afterAll, beforeAll, describe, expect, mock, test } from "bun:test";
import { Window } from "happy-dom";

mock.module("@/services/renderer/compositor/wasm-compositor", () => ({ wasmCompositor: {} }));
const { ExportStalled, guardStall } = await import("./stall");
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

	test("with the page in the background at any time while it waited, it paused there", async () => {
		show("visible");
		const waiting = stall();
		show("hidden");
		show("visible");
		const error = await waiting;
		expect(error.background).toBe(true);
		expect(error.message).toStartWith("The export paused at frame 3 (0.07 s) while this page was in the background");
		const result = getExportFailure(error);
		expect(result.issue).toEqual({ kind: "pausedInBackground" });
		expect(getExportErrorMessage(result, createTranslator("en"))).toStartWith("The export paused while this page was in the background");
		expect(getExportErrorMessage(result, createTranslator("id"))).toStartWith("Ekspor terjeda karena halaman ini sempat di belakang");
	});

	test("a step that started while the page was hidden paused there too", async () => {
		show("hidden");
		const waiting = stall();
		show("visible");
		expect((await waiting).background).toBe(true);
	});

	test("the page in the background before the step started does not count", async () => {
		show("hidden");
		show("visible");
		await new Promise((resolve) => setTimeout(resolve, 5));
		expect((await stall()).background).toBe(false);
	});
});
