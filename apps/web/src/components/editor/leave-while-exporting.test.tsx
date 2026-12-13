import { afterAll, afterEach, beforeAll, describe, expect, mock, spyOn, test } from "bun:test";
import { Window } from "happy-dom";
import { act } from "react";
import type { Root } from "react-dom/client";

mock.module("next/navigation", () => ({
	useRouter: () => ({ prefetch: () => {}, push: () => {}, replace: () => {} }),
	usePathname: () => "/editor/p",
	useSearchParams: () => new URLSearchParams(),
}));
mock.module("@/services/renderer/compositor/wasm-compositor", () => ({ wasmCompositor: {} }));
mock.module("@/services/renderer/gpu-renderer", () => ({
	gpuRenderer: {},
	initializeGpuRenderer: async () => {},
	isGpuAvailable: () => false,
}));
// Loaded before the globals below: some modules choose their code by the presence of a document.
const { EditorCore } = await import("@/core");
const { LocaleProvider } = await import("@/i18n/provider");
const { Dialog } = await import("@/components/ui/dialog");
const { exitStopsExport, LeaveWhileExporting } = await import("./editor-header");

const dom = new Window({ url: "http://127.0.0.1:3000/editor/p" });
const globals = {
	window: dom,
	document: dom.document,
	navigator: dom.navigator,
	Node: dom.Node,
	HTMLElement: dom.HTMLElement,
	IS_REACT_ACT_ENVIRONMENT: true,
};
const originals = Object.keys(globals).map((key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)] as const);
let root: Root | null = null;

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
afterEach(async () => {
	if (root) await act(async () => { root?.unmount(); });
	root = null;
	dom.document.body.innerHTML = "";
	EditorCore.reset();
});

/** The question rendered in place (a Dialog root without its portal), with the export where `state` says. */
async function ask(state: { isExporting: boolean; progress: number }) {
	EditorCore.reset();
	const editor = EditorCore.getInstance();
	editor.save.stop();
	spyOn(editor.project, "getExportState").mockReturnValue({ ...state, result: null } as never);
	const said: string[] = [];
	const { createRoot } = await import("react-dom/client");
	root = createRoot(dom.document.body.appendChild(dom.document.createElement("div")) as never);
	await act(async () => {
		root?.render(
			<LocaleProvider initialLocale="en">
				<Dialog open>
					<LeaveWhileExporting onStay={() => said.push("stay")} onLeave={() => said.push("leave")} />
				</Dialog>
			</LocaleProvider>,
		);
	});
	const button = (choice: string) => dom.document.querySelector(`[data-leave-export="${choice}"]`) as unknown as HTMLButtonElement;
	return { said, button, text: () => dom.document.body.textContent ?? "" };
}

describe("leaving the project while it exports (#1629)", () => {
	test("Exit asks only while the export runs", () => {
		expect(exitStopsExport({ isExporting: true })).toBe(true);
		expect(exitStopsExport({ isExporting: false })).toBe(false);
	});

	test("the question says how far the export is; staying is the first choice, leaving stops it", async () => {
		const { said, button, text } = await ask({ isExporting: true, progress: 0.405 });
		expect(text()).toContain("The export is still running");
		// Rounded, as the export's own progress is.
		expect(text()).toContain("Leaving the project stops it at 41%. Stay to let it finish.");
		expect(button("stay").textContent).toBe("Keep exporting");
		expect(button("leave").textContent).toBe("Stop export and leave");
		await act(async () => { button("stay").click(); });
		// Leaving ends the export under the fading dialog: its words stay as they were.
		const editor = EditorCore.getInstance();
		await act(async () => { button("leave").click(); });
		(editor.project.getExportState as unknown as { mockReturnValue: (value: unknown) => void }).mockReturnValue({ isExporting: false, progress: 0, result: null });
		await act(async () => { editor.project.setActiveProject({ project: {
			metadata: { id: "other", name: "other", createdAt: new Date(0), updatedAt: new Date(0) }, scenes: [], currentSceneId: "main",
			settings: { fps: { numerator: 30, denominator: 1 }, canvasSize: { width: 1920, height: 1080 } },
		} as never }); });
		expect(text()).toContain("Leaving the project stops it at 41%.");
		expect(said).toEqual(["stay", "leave"]);
	});

	test("an export that ended meanwhile leaves nothing to stop", async () => {
		const { button, text } = await ask({ isExporting: false, progress: 1 });
		expect(text()).toContain("The export is no longer running");
		expect(button("stay").textContent).toBe("Stay");
		expect(button("leave").textContent).toBe("Exit project");
	});

	test("the project menu's Exit goes through the question", async () => {
		const source = await Bun.file(new URL("./editor-header.tsx", import.meta.url)).text();
		expect(source).toContain("if (exitStopsExport(editor.project.getExportState())) setOpenDialog(\"leave-export\");");
		expect(source).toContain("onClick={askExit}");
	});
});
