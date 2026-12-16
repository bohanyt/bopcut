import { afterAll, afterEach, beforeAll, expect, mock, spyOn, test } from "bun:test";
import { Window } from "happy-dom";
import { act, type ReactNode } from "react";

// The real router module comes back after this file: other files must not get the fake one.
const realNavigation = { ...(await import("next/navigation")) };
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
const { ProjectNotFoundError } = await import("@/project/not-found");

const dom = new Window({ url: "http://127.0.0.1:3000/editor/gone" });
const globals = { window: dom, document: dom.document, navigator: dom.navigator, Node: dom.Node, HTMLElement: dom.HTMLElement, IS_REACT_ACT_ENVIRONMENT: true };
const originals = Object.keys(globals).map((key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)] as const);
beforeAll(() => {
	for (const [key, value] of Object.entries(globals)) Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
});
afterAll(async () => {
	mock.module("next/navigation", () => realNavigation);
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
	let mounted = true;
	const unmount = async () => {
		if (!mounted) return;
		mounted = false;
		await act(async () => { root.unmount(); });
	};
	cleanups.push(unmount);
	await act(async () => { root.render(<LocaleProvider initialLocale="en">{node}</LocaleProvider>); });
	return unmount;
}
const button = (label: string) => [...dom.document.querySelectorAll("button")].find((node) => node.textContent?.trim() === label) as unknown as HTMLButtonElement;

function missingProject({ failure = new ProjectNotFoundError("gone") as Error, created = Promise.resolve("fresh") } = {}) {
	const editor = EditorCore.getInstance();
	editor.save.stop();
	const spies = [
		spyOn(editor.project, "loadProject").mockRejectedValue(failure),
		spyOn(editor.project, "createNewProject").mockReturnValue(created),
		spyOn(rendererDevice, "start").mockResolvedValue(undefined as never),
	];
	cleanups.push(() => spies.forEach((spy) => spy.mockRestore()));
	return { create: spies[1] };
}
const settle = () => act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });

test("a project that is not there (deleted, or a wrong link) is reported, and no new project takes its place", async () => {
	const { create } = missingProject();
	await render(<EditorProvider projectId="gone"><p>editor</p></EditorProvider>);
	await settle();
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
	await settle();
	await act(async () => { button("New project").click(); });
	expect(create).toHaveBeenCalledWith({ name: "Untitled Project", autoNamed: true });
	expect(replaced).toEqual(["/editor/fresh"]);
});

test("a slow New project does not pull the person back once they left; Back waits for it", async () => {
	let finish: (id: string) => void = () => {};
	const { create } = missingProject({ created: new Promise<string>((resolve) => { finish = resolve; }) });
	const unmount = await render(<EditorProvider projectId="gone"><p>editor</p></EditorProvider>);
	await settle();
	await act(async () => { button("New project").click(); });
	expect(create).toHaveBeenCalledTimes(1);
	expect(button("Back to projects").disabled).toBe(true);
	// The page goes away (browser Back) before the project is made.
	await unmount();
	await act(async () => { finish("late"); });
	await settle();
	expect(replaced).toEqual([]);
});

test("the project open before does not stay behind the page; other failures are not called missing", async () => {
	const editor = EditorCore.getInstance();
	missingProject();
	const open = spyOn(editor.project, "getActiveOrNull").mockReturnValue({ metadata: { id: "before" } } as never);
	const close = spyOn(editor.project, "closeProject").mockImplementation(() => {});
	cleanups.push(() => { open.mockRestore(); close.mockRestore(); });
	const unmount = await render(<EditorProvider projectId="gone"><p>editor</p></EditorProvider>);
	await settle();
	expect(close).toHaveBeenCalledTimes(1);
	await unmount();
	for (const cleanup of cleanups.splice(0).reverse()) await cleanup();

	// A read that fails for another reason, even with "not found" in its words, is a load failure.
	const { create } = missingProject({ failure: new Error("The saved project was not found.") });
	await render(<EditorProvider projectId="broken"><p>editor</p></EditorProvider>);
	await settle();
	expect(dom.document.body.textContent).toContain("Failed to load project");
	// Its page has Back to projects too, but not the missing page's New project.
	expect(dom.document.body.textContent).not.toContain("New project");
	expect(create).not.toHaveBeenCalled();
});
