import { afterAll, expect, mock, spyOn, test } from "bun:test";
import { Window } from "happy-dom";
import { act } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { ReactNode } from "react";

// The real router module comes back after this file: other files must not get the fake one.
const realNavigation = { ...(await import("next/navigation")) };
const went: string[] = [];
mock.module("next/navigation", () => ({
	useRouter: () => ({ back() {}, forward() {}, refresh() {}, push() {}, replace: (to: string) => { went.push(to); }, prefetch() {} }),
	useParams: () => ({}), redirect: () => {},
}));
afterAll(() => { mock.module("next/navigation", () => realNavigation); });
mock.module("@/services/renderer/compositor/wasm-compositor", () => ({ wasmCompositor: {} }));
mock.module("@/services/renderer/gpu-renderer", () => ({
	gpuRenderer: {}, initializeGpuRenderer: async () => {}, isGpuAvailable: () => false,
}));
const { LocaleProvider } = await import("@/i18n/provider");
const { aiDot, AI_PULSES } = await import("@/agent/components/ai-indicator");
const { SaveStatusView, SAVING_SHOWS_AFTER_MS } = await import("./save-status");
const { ProjectLoadFailed } = await import("@/components/providers/editor-provider");
const { EditorCore } = await import("@/core");

const render = (node: ReactNode, locale: "en" | "id" = "en") =>
	renderToStaticMarkup(
		<LocaleProvider initialLocale={locale}>{node}</LocaleProvider>,
	);

test("the AI dot rests once a change is answered, and only pulses a few times for other calls", () => {
	expect(aiDot("working", { outcome: "applied" })).toBe("applied");
	expect(aiDot("working", { outcome: "notApplied" })).toBe("notApplied");
	expect(aiDot("working", {})).toBe("busy");
	expect(aiDot("working", undefined)).toBe("busy");
	// Connected or not, the activity does not matter.
	expect(aiDot("connected", { outcome: "applied" })).toBe("connected");
	expect(aiDot("none", undefined)).toBe("none");
	// About 16 s of pulsing (2 s each), well inside the two minutes the AI still counts as working.
	expect(AI_PULSES * 2).toBeLessThan(120);
	expect(AI_PULSES).toBeGreaterThan(1);
});

test("Saved and Saving take the same room, and Saving shows only after a short wait", () => {
	const saved = render(<SaveStatusView status="saved" error={null} />);
	const saving = render(<SaveStatusView status="saving" error={null} />);
	for (const html of [saved, saving]) {
		// Both labels are always there, in one grid cell, so the width does not change between them.
		expect(html).toContain('data-save-layer="saved"');
		expect(html).toContain('data-save-layer="saving"');
		expect(html).toContain("inline-grid");
	}
	// Saved: shown at once, no wait.
	expect(saved).not.toContain("transition:");
	expect(saved).toMatch(/data-save-layer="saved"[^>]*aria-hidden="false"|aria-hidden="false"[^>]*data-save-layer="saved"/);
	// Saving: "Saved" hides and "Saving" shows only after the wait.
	expect(saving.match(new RegExp(`transition:visibility 0s linear ${SAVING_SHOWS_AFTER_MS}ms`, "g"))).toHaveLength(2);
	expect(SAVING_SHOWS_AFTER_MS).toBeGreaterThanOrEqual(300);
});

test("a failed save shows at once, with its reason", () => {
	const html = render(<SaveStatusView status="failed" error="disk full" />);
	expect(html).toContain('data-save-status="failed"');
	expect(html).not.toContain("transition:");
	expect(html).toContain("disk full");
	expect(render(<SaveStatusView status="hidden" error={null} />)).toBe("");
});

test("a project that failed to open offers Retry, Back to projects and Report a problem", () => {
	let retried = 0;
	const en = render(<ProjectLoadFailed message="Failed to load project" detail="bad file" onRetry={() => retried++} />);
	expect(en).toContain('role="alert"');
	expect(en).toContain("Failed to load project");
	expect(en).toContain("bad file");
	expect(en).toContain(">Retry</button>");
	expect(en).toContain(">Back to projects</button>");
	expect(en).toMatch(/<a [^>]*href="https:\/\/github\.com\/[^"]+\/issues"[^>]*target="_blank"[^>]*>Report a problem<\/a>/);
	const id = render(<ProjectLoadFailed message="x" onRetry={() => {}} />, "id");
	expect(id).toContain(">Coba lagi</button>");
	expect(id).toContain(">Kembali ke proyek</button>");
	expect(id).toContain("Laporkan masalah");
	expect(retried).toBe(0);
});

test("Back to projects closes a project the failed load left open, then leaves", async () => {
	const dom = new Window();
	const keys = ["window", "document", "navigator", "Node", "HTMLElement", "IS_REACT_ACT_ENVIRONMENT"] as const;
	const originals = keys.map((key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)] as const);
	const values = { window: dom, document: dom.document, navigator: dom.navigator, Node: dom.Node, HTMLElement: dom.HTMLElement, IS_REACT_ACT_ENVIRONMENT: true };
	for (const key of keys) Object.defineProperty(globalThis, key, { configurable: true, writable: true, value: values[key] });
	const { project } = EditorCore.getInstance();
	const open = spyOn(project, "getActiveOrNull").mockReturnValue({} as never);
	const close = spyOn(project, "closeProject").mockImplementation(() => {});
	went.length = 0;
	try {
		const { createRoot } = await import("react-dom/client");
		const root = createRoot(dom.document.body.appendChild(dom.document.createElement("div")) as never);
		await act(async () => {
			root.render(
				<LocaleProvider initialLocale="en"><ProjectLoadFailed message="Failed" onRetry={() => {}} /></LocaleProvider>,
			);
		});
		const back = [...dom.document.querySelectorAll("button")].find((button) => button.textContent === "Back to projects") as unknown as HTMLElement;
		await act(async () => { back.click(); });
		expect(close).toHaveBeenCalledTimes(1);
		expect(went).toEqual(["/"]);
		await act(async () => { root.unmount(); });
	} finally {
		open.mockRestore();
		close.mockRestore();
		EditorCore.reset();
		await dom.close();
		for (const [key, descriptor] of originals) {
			if (descriptor) Object.defineProperty(globalThis, key, descriptor);
			else delete (globalThis as Record<string, unknown>)[key];
		}
	}
});
