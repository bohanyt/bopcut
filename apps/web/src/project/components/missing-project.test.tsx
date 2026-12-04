import { afterAll, afterEach, beforeAll, expect, mock, spyOn, test } from "bun:test";
import { Window } from "happy-dom";
import { act, type ReactNode } from "react";

mock.module("@/services/renderer/compositor/wasm-compositor", () => ({ wasmCompositor: {} }));
mock.module("@/services/renderer/gpu-renderer", () => ({ gpuRenderer: {}, initializeGpuRenderer: async () => {}, isGpuAvailable: () => false }));
const replaced: string[] = [];
mock.module("next/navigation", () => ({
	useRouter: () => ({ push: () => {}, replace: (url: string) => replaced.push(url), prefetch: () => {} }),
	useParams: () => ({}), redirect: () => {},
}));
const { EditorCore } = await import("@/core");
const { LocaleProvider } = await import("@/i18n/provider");
const { EditorProvider } = await import("@/components/providers/editor-provider");
const { rendererDevice } = await import("@/services/renderer/renderer-device");

const dom = new Window({ url: "http://127.0.0.1:3000/editor/gone" });
const globals = { window: dom, document: dom.document, navigator: dom.navigator, Node: dom.Node, HTMLElement: dom.HTMLElement, IS_REACT_ACT_ENVIRONMENT: true };
const originals = Object.keys(globals).map((key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)] as const);
beforeAll(() => {
	for (const [key, value] of Object.entries(globals)) Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
});
afterAll(async () => {
	EditorCore.reset();
	await dom.close();
	for (const [key, descriptor] of originals) {
		if (descriptor) Object.defineProperty(globalThis, key, descriptor);
		else delete (globalThis as Record<string, unknown>)[key];
	}
});
const cleanups: (() => unknown)[] = [];
afterEach(async () => {
	for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
	replaced.length = 0;
});

async function render(node: ReactNode) {
	const { createRoot } = await import("react-dom/client");
	const root = createRoot(dom.document.body.appendChild(dom.document.createElement("div")) as never);
	cleanups.push(() => act(async () => { root.unmount(); }));
	await act(async () => { root.render(<LocaleProvider initialLocale="en">{node}</LocaleProvider>); });
}
const button = (label: string) => [...dom.document.querySelectorAll("button")].find((node) => node.textContent?.trim() === label) as unknown as HTMLButtonElement;

function missingProject() {
	const editor = EditorCore.getInstance();
	editor.save.stop();
	const spies = [
		spyOn(editor.project, "loadProject").mockRejectedValue(new Error("Project with id gone not found")),
		spyOn(editor.project, "createNewProject").mockResolvedValue("fresh"),
		spyOn(rendererDevice, "start").mockResolvedValue(undefined as never),
	];
	cleanups.push(() => spies.forEach((spy) => spy.mockRestore()));
	return { create: spies[1] };
}

test("a project that is not there (deleted, or a wrong link) is reported, and no new project takes its place", async () => {
	const { create } = missingProject();
	await render(<EditorProvider projectId="gone"><p>editor</p></EditorProvider>);
	await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
	expect(dom.document.body.textContent).toContain("Project not found");
	expect(dom.document.body.textContent).toContain("It may have been deleted");
	expect(dom.document.body.textContent).not.toContain("editor");
	expect(create).not.toHaveBeenCalled();
	expect(replaced).toEqual([]);

	await act(async () => { button("Back to projects").click(); });
	expect(replaced).toEqual(["/"]);
	expect(create).not.toHaveBeenCalled();
});

test("New project on that page makes one and opens it in place of the missing address", async () => {
	const { create } = missingProject();
	await render(<EditorProvider projectId="gone"><p>editor</p></EditorProvider>);
	await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
	await act(async () => { button("New project").click(); });
	expect(create).toHaveBeenCalledWith({ name: "Untitled Project" });
	expect(replaced).toEqual(["/editor/fresh"]);
});
