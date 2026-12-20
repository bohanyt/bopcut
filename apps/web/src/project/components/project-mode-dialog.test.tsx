import { afterAll, beforeAll, expect, mock, spyOn, test } from "bun:test";
import { Window } from "happy-dom";
import { act, type ReactNode } from "react";

// The Radix dialog does not render in happy-dom: a plain stand-in shows its content while open.
const realDialog = { ...(await import("@/components/ui/dialog")) };
const plain = ({ children }: { children?: ReactNode }) => <div>{children}</div>;
mock.module("@/components/ui/dialog", () => ({
	...realDialog,
	Dialog: ({ open, children }: { open: boolean; children?: ReactNode }) => (open ? <div>{children}</div> : null),
	DialogBody: plain, DialogContent: plain, DialogHeader: plain, DialogTitle: plain, DialogDescription: plain,
}));
mock.module("@/services/renderer/compositor/wasm-compositor", () => ({ wasmCompositor: {} }));
mock.module("@/services/renderer/gpu-renderer", () => ({ gpuRenderer: {}, initializeGpuRenderer: async () => {}, isGpuAvailable: () => false }));
const pushed: string[] = [];
mock.module("next/navigation", () => ({ useRouter: () => ({ push: (url: string) => pushed.push(url), replace: () => {}, prefetch: () => {} }), redirect: () => {} }));
const { EditorCore } = await import("@/core");
const { LocaleProvider } = await import("@/i18n/provider");
const { ProjectModeDialog } = await import("./project-mode-dialog");
const { NewProjectButton } = await import("@/home/projects-tab");
const { useProjectsStore } = await import("@/home/projects-store");

const dom = new Window({ url: "http://127.0.0.1:3000/" });
const globals = { window: dom, document: dom.document, navigator: dom.navigator, Node: dom.Node, HTMLElement: dom.HTMLElement, localStorage: dom.localStorage, IS_REACT_ACT_ENVIRONMENT: true };
const originals = Object.keys(globals).map((key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)] as const);
beforeAll(() => {
	for (const [key, value] of Object.entries(globals)) Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
});
afterAll(async () => {
	mock.module("@/components/ui/dialog", () => realDialog);
	EditorCore.reset();
	await dom.close();
	for (const [key, descriptor] of originals) {
		if (descriptor) Object.defineProperty(globalThis, key, descriptor);
		else delete (globalThis as Record<string, unknown>)[key];
	}
});

async function render(node: ReactNode) {
	const { createRoot } = await import("react-dom/client");
	const root = createRoot(dom.document.body.appendChild(dom.document.createElement("div")) as never);
	await act(async () => { root.render(<LocaleProvider initialLocale="en">{node}</LocaleProvider>); });
	return root;
}
const button = (label: string) => [...dom.document.querySelectorAll("button")].find((node) => node.textContent?.includes(label)) as unknown as HTMLButtonElement;

test("a new project is made with the mode chosen for it, or none; generating cannot be chosen yet", async () => {
	const editor = EditorCore.getInstance();
	editor.save.stop();
	// Left from before: a search and a mode filter the new project would not match, and the archive view (#1165).
	useProjectsStore.setState({ searchQuery: "zz no match", modeFilter: "creating", showArchived: true });
	const create = spyOn(editor.project, "createNewProject").mockResolvedValue("new-id");
	const root = await render(<NewProjectButton />);
	try {
		await act(async () => { button("New project").click(); });
		expect(dom.document.body.textContent).toContain("What is this project for?");
		expect(button("Generating").disabled).toBe(true);
		expect(button("Generating").textContent).toContain("Coming soon");
		await act(async () => { button("Editing").click(); });
		expect(create).toHaveBeenCalledWith({ name: "New project", mode: "editing", autoNamed: true, canvasSize: { width: 1080, height: 1920 } });
		expect(pushed.at(-1)).toBe("/editor/new-id");
		// Back on the list it shows: nothing left from before hides it.
		expect(useProjectsStore.getState()).toMatchObject({ searchQuery: "", modeFilter: "all", showArchived: false });
		// A search and a filter it matches stay.
		useProjectsStore.setState({ searchQuery: "new", modeFilter: "editing" });
		await act(async () => { button("New project").click(); });
		await act(async () => { button("Editing").click(); });
		expect(useProjectsStore.getState()).toMatchObject({ searchQuery: "new", modeFilter: "editing" });
		useProjectsStore.setState({ searchQuery: "", modeFilter: "all" });
		expect(dom.document.body.textContent).not.toContain("What is this project for?");

		await act(async () => { button("New project").click(); });
		await act(async () => { button("Start without a mode").click(); });
		expect(create).toHaveBeenLastCalledWith({ name: "New project", mode: undefined, autoNamed: true, canvasSize: undefined });
	} finally {
		await act(async () => { root.unmount(); });
		create.mockRestore();
	}
});

test("a new project starts with the frame on its card, the one picked, or the first clip's (#1721)", async () => {
	dom.localStorage.clear();
	const chosen: unknown[] = [];
	const dialog = (isOpen: boolean) => <LocaleProvider initialLocale="en"><ProjectModeDialog isOpen={isOpen} purpose="new" onOpenChange={() => {}} onChoose={(...choice) => chosen.push(choice)} /></LocaleProvider>;
	const root = await render(dialog(true));
	const reopen = async () => {
		await act(async () => { root.render(dialog(false)); });
		await act(async () => { root.render(dialog(true)); });
	};
	const radios = () => [...dom.document.querySelectorAll("input[type=radio]")] as unknown as HTMLInputElement[];
	const pick = (value: string) => act(async () => { radios().find((radio) => radio.value === value)!.click(); });
	try {
		await reopen();
		expect(radios().map((radio) => [radio.value, radio.checked])).toEqual([["9:16", false], ["16:9", false], ["1:1", false], ["match", false]]);
		expect(button("Editing").textContent).toContain("Vertical 9:16");
		expect(button("Creating").textContent).toContain("Wide 16:9");
		await act(async () => { button("Editing").click(); });
		await act(async () => { button("Creating").click(); });
		await act(async () => { button("Start without a mode").click(); });
		expect(chosen.splice(0)).toEqual([["editing", "9:16"], ["creating", "16:9"], [null, "match"]]);

		await pick("1:1");
		expect(button("Editing").textContent).toContain("Square 1:1");
		expect(button("Creating").textContent).toContain("Square 1:1");
		await act(async () => { button("Start without a mode").click(); });
		await act(async () => { button("Editing").click(); });
		expect(chosen.splice(0)).toEqual([[null, "1:1"], ["editing", "1:1"]]);

		// Next time nothing is picked yet, and Editing starts with what was last picked for it. Creating is not changed.
		await reopen();
		expect(radios().some((radio) => radio.checked)).toBe(false);
		expect(button("Editing").textContent).toContain("Square 1:1");
		expect(button("Creating").textContent).toContain("Wide 16:9");
		await pick("match");
		await act(async () => { button("Editing").click(); });
		await reopen();
		expect(button("Editing").textContent).toContain("Match my first clip");

		// Something unreadable is no reason to fail.
		dom.localStorage.setItem("bopcut-new-project-frames", '{"editing":"7:3"');
		await reopen();
		expect(button("Editing").textContent).toContain("Vertical 9:16");
		dom.localStorage.setItem("bopcut-new-project-frames", '{"editing":"7:3"}');
		await reopen();
		expect(button("Editing").textContent).toContain("Vertical 9:16");
	} finally {
		dom.localStorage.clear();
		await act(async () => { root.unmount(); });
	}
});

test("changing a mode shows the current one and can clear it", async () => {
	const chosen: unknown[] = [];
	const root = await render(<ProjectModeDialog isOpen purpose="change" current="creating" onOpenChange={() => {}} onChoose={(mode) => chosen.push(mode)} />);
	try {
		expect(button("Creating").getAttribute("aria-pressed")).toBe("true");
		// Only a new project picks its frame here.
		expect(dom.document.querySelectorAll("input[type=radio]")).toHaveLength(0);
		expect(button("Editing").textContent).not.toContain("9:16");
		expect(button("Editing").getAttribute("aria-pressed")).toBe("false");
		await act(async () => { button("Editing").click(); });
		await act(async () => { button("No mode").click(); });
		expect(chosen).toEqual(["editing", null]);
	} finally {
		await act(async () => { root.unmount(); });
	}
});
