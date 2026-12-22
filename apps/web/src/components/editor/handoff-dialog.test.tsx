import { afterAll, afterEach, beforeAll, expect, mock, spyOn, test } from "bun:test";
import { Window } from "happy-dom";
import { act } from "react";
import type { Root } from "react-dom/client";

mock.module("@/services/renderer/compositor/wasm-compositor", () => ({ wasmCompositor: {} }));
mock.module("@/services/renderer/gpu-renderer", () => ({ gpuRenderer: {}, initializeGpuRenderer: async () => {}, isGpuAvailable: () => false }));
// Loaded before the globals below: some modules choose their code by the presence of a document.
const { EditorCore } = await import("@/core");
const { LocaleProvider } = await import("@/i18n/provider");
const { en } = await import("@/i18n/en");
const { LEFT_REASONS } = await import("@/export/editor-targets");
const { Dialog } = await import("@/components/ui/dialog");
const { HandoffSteps } = await import("./handoff-dialog");

const dom = new Window({ url: "http://127.0.0.1:3000/editor/p" });
const asked: string[] = [];
const downloads: string[] = [];
let answer: () => Response = () => Response.json({});
const globals = {
	window: dom, document: dom.document, navigator: dom.navigator, Node: dom.Node, HTMLElement: dom.HTMLElement, IS_REACT_ACT_ENVIRONMENT: true,
	fetch: async (url: string) => { asked.push(url); return answer(); },
};
const originals = Object.keys(globals).map((key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)] as const);
let root: Root | null = null;

beforeAll(() => {
	for (const [key, value] of Object.entries(globals)) Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
	dom.HTMLAnchorElement.prototype.click = function () { downloads.push(this.download); };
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
	asked.length = downloads.length = 0;
	EditorCore.reset();
});

async function open({ saves = true } = {}) {
	EditorCore.reset();
	const editor = EditorCore.getInstance();
	editor.save.stop();
	spyOn(editor.project, "getActive").mockReturnValue({ metadata: { id: "p1", name: "Film" } } as never);
	const save = spyOn(editor.project, "saveCurrentProject").mockResolvedValue(saves);
	const { createRoot } = await import("react-dom/client");
	root = createRoot(dom.document.body.appendChild(dom.document.createElement("div")) as never);
	await act(async () => root!.render(<LocaleProvider initialLocale="en"><Dialog open><HandoffSteps onClose={() => {}} /></Dialog></LocaleProvider>));
	return save;
}
const press = (name: string) => act(async () => { (dom.document.querySelector(`[data-handoff="${name}"]`) as unknown as HTMLButtonElement).click(); });

test("the chosen editor's file is saved after the project, then what is not in it is told, with the captions one press away", async () => {
	answer = () => Response.json({ fileName: "Film premiere", xml: "<xmeml/>", srt: "1\n", left: [{ reason: "text", count: 2, names: ["Title", "End"] }, { reason: "captions", count: 1, names: ["Hi"] }] });
	const save = await open();
	await press("premiere");
	expect(save).toHaveBeenCalledTimes(1);
	expect(asked).toEqual(["/api/storage/projects/p1/editor-timeline?for=premiere"]);
	expect(downloads).toEqual(["Film premiere.xml"]);
	const said = dom.document.querySelector('[data-handoff="saved"]')!.textContent;
	expect(said).toContain(en["handoff.next.premiere"]);
	expect(said).toContain(`${en["handoff.reason.text"]} (2)`);
	expect(said).toContain(en["handoff.reason.captions"]);
	await press("srt");
	expect(downloads).toEqual(["Film premiere.xml", "Film premiere.srt"]);
});

test("a project that could not be saved is not sent on", async () => {
	await open({ saves: false });
	await press("resolve");
	expect([asked, downloads]).toEqual([[], []]);
});

test("a server that refuses leaves the choice, and nothing is downloaded", async () => {
	answer = () => Response.json({ error: "No timeline was saved for this project." }, { status: 400 });
	await open();
	await press("resolve");
	expect(asked).toEqual(["/api/storage/projects/p1/editor-timeline?for=resolve"]);
	expect(downloads).toEqual([]);
	expect(dom.document.querySelector('[data-handoff="saved"]')).toBeNull();
	expect(dom.document.querySelector('[data-handoff="resolve"]')).not.toBeNull();
});

test("everything that can stay behind has its words", () => {
	for (const reason of Object.keys(LEFT_REASONS)) expect(en[`handoff.reason.${reason}` as keyof typeof en]).toBeTruthy();
});
