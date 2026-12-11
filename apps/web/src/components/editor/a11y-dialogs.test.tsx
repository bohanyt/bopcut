import { afterAll, afterEach, beforeAll, expect, mock, spyOn, test } from "bun:test";
import { Window } from "happy-dom";
import { act, type ReactNode } from "react";
import type { Root } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { fixture } from "@/timeline/__tests__/compound-fixtures";

mock.module("@/services/renderer/compositor/wasm-compositor", () => ({ wasmCompositor: {} }));
mock.module("@/services/renderer/gpu-renderer", () => ({
	gpuRenderer: {}, initializeGpuRenderer: async () => {}, isGpuAvailable: () => false,
}));
// Loaded before the globals below: some modules choose their code by the presence of a document.
const { EditorCore } = await import("@/core");
const { LocaleProvider } = await import("@/i18n/provider");
const { TooltipProvider } = await import("@/components/ui/tooltip");
const { Section, SectionContent, SectionHeader, SectionTitle } = await import("@/components/section");
const { ExportError } = await import("./export-button");
const { Captions } = await import("@/subtitles/components/assets-view");

const dom = new Window();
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
const en = (node: ReactNode) => renderToStaticMarkup(<LocaleProvider initialLocale="en"><TooltipProvider>{node}</TooltipProvider></LocaleProvider>);
const source = (path: string) => Bun.file(new URL(path, import.meta.url)).text();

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

test("a collapsible section's header says whether it is open, and a closed one is out of reach", () => {
	const html = en(
		<Section collapsible defaultOpen={false}>
			<SectionHeader><SectionTitle>Format</SectionTitle></SectionHeader>
			<SectionContent><input aria-label="Width" /></SectionContent>
		</Section>,
	);
	const header = /<button type="button" class="[^"]*" aria-expanded="false" aria-controls="([^"]+)"/.exec(html);
	expect(header).not.toBeNull();
	expect(html).toContain(`id="${header![1]}" inert=""`);
	// The chevron toggles for the pointer only: one tab stop and one name per header.
	expect(html).toMatch(/<button[^>]*tabindex="-1"[^>]*aria-hidden="true"/);
});

test("a failed export is announced and focus lands on Retry inside the popover", async () => {
	const { createRoot } = await import("react-dom/client");
	root = createRoot(dom.document.body.appendChild(dom.document.createElement("div")) as never);
	await act(async () => {
		root?.render(
			<LocaleProvider initialLocale="en">
				<ExportError result={{ success: false, error: "Unknown export error" } as never} isRetrying={false}
					onRetry={() => {}} onBack={() => {}} onAllowMissing={() => {}} />
			</LocaleProvider>,
		);
	});
	expect(dom.document.querySelector("[role='alert']")?.textContent).toContain("Export failed");
	expect((dom.document.activeElement as unknown as HTMLElement | null)?.textContent).toContain("Retry");
});

test("an export error that repeats offers no Retry, and a blocked Copy shows the text to select", async () => {
	const { createRoot } = await import("react-dom/client");
	root = createRoot(dom.document.body.appendChild(dom.document.createElement("div")) as never);
	const clipboard = Object.getOwnPropertyDescriptor(dom.navigator, "clipboard");
	// A plain-HTTP page has no clipboard API.
	Object.defineProperty(dom.navigator, "clipboard", { configurable: true, value: undefined });
	try {
		await act(async () => {
			root?.render(
				<LocaleProvider initialLocale="en">
					<ExportError result={{ success: false, error: "odd size", issue: { kind: "evenDimensions", width: 1081, height: 1920 } } as never}
						isRetrying={false} onRetry={() => {}} onBack={() => {}} onAllowMissing={() => {}} />
				</LocaleProvider>,
			);
		});
		const buttons = [...dom.document.querySelectorAll("button")].map((button) => button.textContent);
		expect(buttons.some((text) => text?.includes("Retry"))).toBe(false);
		expect((dom.document.activeElement as unknown as HTMLElement | null)?.textContent).toContain("Change export settings");
		const copy = [...dom.document.querySelectorAll("button")].find((button) => button.textContent?.includes("Copy"));
		await act(async () => { (copy as unknown as HTMLButtonElement).click(); });
		expect((dom.document.querySelector("textarea") as unknown as HTMLTextAreaElement | null)?.value).toBe("odd size");
	} finally {
		if (clipboard) Object.defineProperty(dom.navigator, "clipboard", clipboard);
		else Reflect.deleteProperty(dom.navigator, "clipboard");
	}
});

test("the Captions panel announces its errors, warnings and steps, and says why Generate is off", () => {
	const editor = EditorCore.getInstance();
	editor.save.stop();
	const scenes = fixture();
	editor.project.setActiveProject({
		project: {
			metadata: { id: "p", name: "p", createdAt: new Date(0), updatedAt: new Date(0) },
			scenes, currentSceneId: "main",
			settings: { fps: { numerator: 30, denominator: 1 }, canvasSize: { width: 1920, height: 1080 } },
		} as never,
	});
	editor.scenes.setScenes({ scenes, activeSceneId: "main" });
	spyOn(editor.diagnostics, "getActive").mockReturnValue([{ id: "busy", severity: "warning", message: "Another transcription is running" }] as never);
	const html = en(<Captions />);
	expect(html).toMatch(/<p role="status" class="sr-only">/);
	const describedBy = /aria-describedby="([^"]+)"/.exec(html);
	expect(describedBy).not.toBeNull();
	expect(html).toContain(`id="${describedBy![1]}" class="sr-only">Another transcription is running<`);
});

// Radix dialogs and popovers do not open in this test document; their markup is checked in the source.
test("the link dialog submits with Enter and announces its error and progress", async () => {
	const dialog = await source("./panels/assets/from-url-dialog.tsx");
	expect(dialog).toMatch(/<form[\s\S]*onSubmit=[\s\S]*<Button type="submit"/);
	expect(dialog).toContain('<div role="alert"');
	expect(dialog).toContain('<p role="status"');
});

test("the export format and quality choices are named groups", async () => {
	const exportButton = await source("./export-button.tsx");
	expect(exportButton).toMatch(/<RadioGroup\s+aria-label=\{t\("export\.format"\)\}/);
	expect(exportButton).toMatch(/<RadioGroup\s+aria-label=\{t\("export\.quality"\)\}/);
});

test("the font picker's search is named, and it has no tabs that filter nothing", async () => {
	const picker = await source("../ui/font-picker.tsx");
	expect(picker).toContain('aria-label={t("text.searchAllFonts")}');
	expect(picker).not.toContain("text.myFonts");
	expect(picker).toContain('<div role="alert"');
});
