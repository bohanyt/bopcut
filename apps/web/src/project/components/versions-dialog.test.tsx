import { afterAll, afterEach, beforeAll, expect, spyOn, test } from "bun:test";
import { mock } from "bun:test";
import { Window } from "happy-dom";
import { act, type ReactNode } from "react";
import type { Root } from "react-dom/client";
import type { ProjectVersion } from "@/services/storage/types";
import { TICKS_PER_SECOND } from "@/wasm/ticks";

mock.module("@/services/renderer/compositor/wasm-compositor", () => ({ wasmCompositor: {} }));
mock.module("@/services/renderer/gpu-renderer", () => ({ gpuRenderer: {}, initializeGpuRenderer: async () => {}, isGpuAvailable: () => false }));
const { EditorCore } = await import("@/core");
const { LocaleProvider } = await import("@/i18n/provider");
const { TooltipProvider } = await import("@/components/ui/tooltip");
const { createTranslator } = await import("@/i18n/translate");
const { storageService } = await import("@/services/storage/service");
const { Versions, versionTitle } = await import("./versions-dialog");

const dom = new Window({ url: "http://127.0.0.1:3000/" });
const globals = { window: dom, document: dom.document, navigator: dom.navigator, Node: dom.Node, HTMLElement: dom.HTMLElement, HTMLInputElement: dom.HTMLInputElement, Event: dom.Event, CustomEvent: dom.CustomEvent, IS_REACT_ACT_ENVIRONMENT: true };
const originals = Object.keys(globals).map((key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)] as const);
let root: Root | null = null;
const spies: { mockRestore: () => void }[] = [];
beforeAll(() => {
	for (const [key, value] of Object.entries(globals)) Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
});
afterEach(async () => {
	if (root) await act(async () => { root?.unmount(); });
	root = null;
	dom.document.body.innerHTML = "";
	for (const spy of spies.splice(0)) spy.mockRestore();
	EditorCore.reset();
});
afterAll(async () => {
	await dom.close();
	for (const [key, descriptor] of originals) {
		if (descriptor) Object.defineProperty(globalThis, key, descriptor);
		else delete (globalThis as Record<string, unknown>)[key];
	}
});

const version = (id: string, kind: ProjectVersion["kind"], label?: string): ProjectVersion =>
	({ id, at: "2026-12-16T07:05:00.000Z", kind, ...(label && { label }), duration: 83 * TICKS_PER_SECOND, clips: 12, revision: id });

async function render(node: ReactNode, list: () => Promise<ProjectVersion[]>) {
	EditorCore.reset();
	const editor = EditorCore.getInstance();
	editor.save.stop();
	editor.project.setActiveProject({ project: { metadata: { id: "p", name: "p", createdAt: new Date(0), updatedAt: new Date(0) }, scenes: [], currentSceneId: "", settings: {} } as never });
	const listed = spyOn(storageService, "listProjectVersions").mockImplementation(list);
	spies.push(listed, spyOn(editor.save, "settleProject").mockResolvedValue(null));
	const { createRoot } = await import("react-dom/client");
	root = createRoot(dom.document.body.appendChild(dom.document.createElement("div")) as never);
	await act(async () => { root?.render(<LocaleProvider initialLocale="en"><TooltipProvider>{node}</TooltipProvider></LocaleProvider>); });
	return listed;
}
const text = () => dom.document.body.textContent ?? "";
const button = (label: string) => [...dom.document.querySelectorAll("button")].find((node) => node.textContent === label || node.getAttribute("aria-label")?.startsWith(label)) as unknown as HTMLButtonElement;

test("lists why and when each version was kept, with its length and clips; only saved ones can be deleted", async () => {
	const versions = [version("3", "draft", "Cut the pauses"), version("2", "saved", "Before the intro"), version("1", "export", "final.mp4")];
	const listed = await render(<Versions onRestored={() => {}} />, async () => versions);
	const rows = [...dom.document.querySelectorAll("[data-version]")];
	expect(rows.map((row) => row.querySelector("span")?.textContent)).toEqual(["Before agent draft: Cut the pauses", "Before the intro", "Exported: final.mp4"]);
	expect(rows[0].textContent).toContain("01:23 · 12 clips");
	expect(rows.map((row) => row.querySelectorAll("button").length)).toEqual([1, 2, 1]);
	expect(button("Restore: Before the intro, ")).toBeDefined();

	const removed = spyOn(storageService, "deleteProjectVersion").mockResolvedValue(undefined);
	spies.push(removed);
	// The row asks first, with Cancel under the finger, and Cancel goes back to the trash button.
	await act(async () => { button("Delete version: Before the intro").click(); });
	expect(text()).toContain("It will be gone for good.");
	expect(dom.document.activeElement?.textContent).toBe("Cancel");
	await act(async () => { button("Cancel").click(); });
	expect(dom.document.activeElement?.getAttribute("aria-label")).toBe("Delete version: Before the intro");
	expect(removed).not.toHaveBeenCalled();

	await act(async () => { button("Delete version: Before the intro").click(); });
	versions.splice(1, 1);
	await act(async () => { button("Delete version: Before the intro").click(); });
	expect(removed).toHaveBeenCalledWith({ projectId: "p", versionId: "2" });
	expect(listed).toHaveBeenCalledTimes(2);
	expect(dom.document.querySelectorAll("[data-version]")).toHaveLength(2);
	expect(dom.document.querySelector("[role=status]")?.textContent).toBe("Version deleted.");
});

test("no versions yet, and a list that could not be read, say what to do", async () => {
	let fail = true;
	await render(<Versions onRestored={() => {}} />, async () => {
		if (fail) throw new Error("The editor's server does not answer");
		return [];
	});
	expect(dom.document.querySelector("[role=alert]")?.textContent).toContain("The versions could not be read.");
	fail = false;
	await act(async () => { button("Retry").click(); });
	expect(text()).toContain("No versions yet.");
	expect(dom.document.querySelector("[role=alert]")).toBeNull();
});

test("a failed restore keeps the dialog open and says why; nothing is asked first", async () => {
	let closed = 0;
	await render(<Versions onRestored={() => { closed++; }} />, async () => [version("1", "draft")]);
	const load = spyOn(storageService, "loadProjectVersion").mockRejectedValue(new Error("This version is no longer kept"));
	spies.push(load);
	await act(async () => { button("Restore: ").click(); });
	expect(load).toHaveBeenCalledWith({ projectId: "p", versionId: "1" });
	expect(closed).toBe(0);
	expect(dom.document.querySelector("[role=status]")?.textContent).toBe("The version was not restored. It is no longer kept. Newer versions took its place, or it was deleted.");
	expect(button("Restore: ").getAttribute("aria-disabled")).toBeNull();
});

test("saving names the version it kept, also when nothing changed since the latest one", async () => {
	await render(<Versions onRestored={() => {}} />, async () => []);
	const keep = spyOn(storageService, "keepProjectVersion").mockResolvedValueOnce({ version: version("1", "saved"), made: true });
	spies.push(keep);
	const said = () => dom.document.querySelector("[role=status]")?.textContent;
	await act(async () => { button("Save version").click(); });
	expect(keep).toHaveBeenCalledWith({ projectId: "p", kind: "saved", label: undefined });
	expect(said()).toBe("Version saved.");
	keep.mockResolvedValueOnce({ version: version("1", "saved", "Before the intro"), made: false });
	await act(async () => { button("Save version").click(); });
	expect(said()).toBe("Nothing changed since the latest version, so no second copy was made. It is in the list as “Before the intro”.");
});

test("a version without a name still says what it is, in both languages", () => {
	const en = createTranslator("en"), id = createTranslator("id");
	expect((["draft", "export", "restore", "saved"] as const).map((kind) => versionTitle({ kind }, en))).toEqual(["Before an agent draft", "Exported", "Before restoring a version", "Saved by you"]);
	expect(versionTitle({ kind: "draft", label: "Potong jeda" }, id)).toBe("Sebelum draf agen: Potong jeda");
});
