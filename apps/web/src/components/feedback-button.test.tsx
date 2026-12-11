import { afterAll, afterEach, beforeAll, describe, expect, mock, spyOn, test } from "bun:test";
import { Window } from "happy-dom";
import { act, type ReactNode } from "react";

// The Radix dialog does not render in happy-dom: a plain stand-in shows its content while open, with a
// button standing in for Escape and the close button.
const realDialog = { ...(await import("@/components/ui/dialog")) };
const plain = ({ children }: { children?: ReactNode }) => <div>{children}</div>;
mock.module("@/components/ui/dialog", () => ({
	...realDialog,
	Dialog: ({ open, onOpenChange, children }: { open: boolean; onOpenChange: (open: boolean) => void; children?: ReactNode }) => (open ? (
		<div data-dialog="">
			<button type="button" onClick={() => onOpenChange(false)}>Escape</button>
			{children}
		</div>
	) : null),
	DialogContent: plain, DialogHeader: plain, DialogTitle: plain, DialogDescription: plain,
}));
mock.module("@/services/renderer/compositor/wasm-compositor", () => ({ wasmCompositor: {} }));
mock.module("@/services/renderer/gpu-renderer", () => ({ gpuRenderer: {}, initializeGpuRenderer: async () => {}, isGpuAvailable: () => false }));
const { EditorCore } = await import("@/core");
const { LocaleProvider } = await import("@/i18n/provider");
const { toast } = await import("sonner");
const { FeedbackButton, previewPicture, readFormMessage } = await import("./feedback-button");
const { FEEDBACK_ORIGIN, PUBLIC_SITE, feedbackEmbedUrl, feedbackUrl } = await import("@/site/brand");

// The form's page is never fetched: the tests play its part with messages.
const dom = new Window({ url: "http://127.0.0.1:3000/editor/p", settings: { disableIframePageLoading: true } });
const globals = { window: dom, document: dom.document, navigator: dom.navigator, Node: dom.Node, HTMLElement: dom.HTMLElement, IS_REACT_ACT_ENVIRONMENT: true };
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

const cleanups: (() => unknown)[] = [];
afterEach(async () => {
	for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
	dom.document.body.innerHTML = "";
});

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
/** A message as the editor's window receives it; `source` is the window that sent it. */
const message = ({ data, origin = FEEDBACK_ORIGIN, source }: { data: unknown; origin?: string; source: object }) => ({ data, origin, source: source as never });

async function render({ locale = "en", loadTimeoutMs }: { locale?: "en" | "id"; loadTimeoutMs?: number } = {}) {
	const { createRoot } = await import("react-dom/client");
	const root = createRoot(dom.document.body.appendChild(dom.document.createElement("div")) as never);
	cleanups.push(() => act(async () => root.unmount()));
	await act(async () => { root.render(<LocaleProvider initialLocale={locale}><FeedbackButton loadTimeoutMs={loadTimeoutMs} /></LocaleProvider>); });
	return dom.document.querySelector("button")!;
}

/** Opens the dialog and stands in for the form's window, whose messages the test then sends. */
async function open(options: { locale?: "en" | "id"; loadTimeoutMs?: number } = {}) {
	const button = await render(options);
	await act(async () => { button.click(); });
	const frame = dom.document.querySelector("iframe")!;
	const form = { postMessage: mock((_data: unknown, _origin: string) => {}) };
	Object.defineProperty(frame, "contentWindow", { configurable: true, get: () => form });
	const say = ({ data, origin = FEEDBACK_ORIGIN }: { data: unknown; origin?: string }) =>
		act(async () => { dom.dispatchEvent(new dom.MessageEvent("message", { data, origin, source: form as never }) as never); });
	return { frame, form, say };
}

describe("the feedback form's address", () => {
	test("is the site's embed page, with the build, the language and the theme, and nothing else", () => {
		const url = new URL(feedbackEmbedUrl({ locale: "id", theme: "dark", version: "a0f36227" }));
		expect(url.origin).toBe(FEEDBACK_ORIGIN);
		expect(url.pathname).toBe("/embed");
		expect([...url.searchParams]).toEqual([["from", "app"], ["v", "a0f36227"], ["lang", "id"], ["theme", "dark"]]);
		expect(feedbackEmbedUrl({ locale: "fr", theme: "light", version: "" })).toBe(`${FEEDBACK_ORIGIN}/embed?from=app&lang=en&theme=light`);
		// The page in a new tab, offered when the form cannot load, is the plain page.
		expect(feedbackUrl({ locale: "en", version: "" })).toBe(`${PUBLIC_SITE.feedback}?from=app&lang=en`);
	});
});

describe("messages from the form", () => {
	const frame = {} as never;
	test("are taken only from the form's window, at the feedback site, in the form's shape", () => {
		expect(readFormMessage({ event: message({ data: { bopcutFeedback: 1, type: "ready" }, source: frame }), frame })).toEqual({ type: "ready" });
		expect(readFormMessage({ event: message({ data: { bopcutFeedback: 1, type: "size", height: 612 }, source: frame }), frame })).toEqual({ type: "size", height: 612 });
		expect(readFormMessage({ event: message({ data: { bopcutFeedback: 1, type: "preview-request" }, source: frame }), frame })).toEqual({ type: "preview-request" });
		expect(readFormMessage({ event: message({ data: { bopcutFeedback: 1, type: "sent", id: 42 }, source: frame }), frame })).toEqual({ type: "sent", id: 42 });
		// Another site, another window, no form yet.
		expect(readFormMessage({ event: message({ data: { bopcutFeedback: 1, type: "sent", id: 1 }, source: frame, origin: "https://example.com" }), frame })).toBeNull();
		expect(readFormMessage({ event: message({ data: { bopcutFeedback: 1, type: "sent", id: 1 }, source: {} }), frame })).toBeNull();
		expect(readFormMessage({ event: message({ data: { bopcutFeedback: 1, type: "ready" }, source: frame }), frame: null })).toBeNull();
		// Not the form's shape.
		for (const data of [null, "ready", { type: "ready" }, { bopcutFeedback: 1, type: "close" }, { bopcutFeedback: 1, type: "size", height: -1 }, { bopcutFeedback: 1, type: "size", height: "9" }, { bopcutFeedback: 1, type: "sent", id: 1.5 }]) {
			expect(readFormMessage({ event: message({ data: data, source: frame }), frame })).toBeNull();
		}
	});
});

describe("the preview picture", () => {
	const editor = ({ active = true, duration = 10, snapshot }: { active?: boolean; duration?: number; snapshot?: () => Promise<unknown> }) => ({
		project: { getActiveOrNull: () => (active ? {} : null) },
		timeline: { getTotalDuration: () => duration },
		renderer: { createSnapshot: snapshot ?? (async () => ({ success: true, blob: new Blob(["png"], { type: "image/png" }), filename: "frame.png" })) },
	}) as never;

	test("is the frame at the playhead, or says why there is none", async () => {
		const picture = await previewPicture(editor({}));
		expect("image" in picture && picture.image.type).toBe("image/png");
		expect(await previewPicture(editor({ active: false }))).toEqual({ error: "empty" });
		expect(await previewPicture(editor({ duration: 0 }))).toEqual({ error: "empty" });
		expect(await previewPicture(editor({ snapshot: async () => ({ success: false, error: "decode" }) }))).toEqual({ error: "failed" });
		expect(await previewPicture(editor({ snapshot: async () => { throw new Error("gpu lost"); } }))).toEqual({ error: "failed" });
	});
});

describe("the feedback dialog", () => {
	test("opens the form inside the editor, sandboxed, without telling it the editor's address", async () => {
		const { frame } = await open({ locale: "id" });
		const src = new URL(frame.getAttribute("src")!);
		expect(src.origin + src.pathname).toBe(`${FEEDBACK_ORIGIN}/embed`);
		expect(src.searchParams.get("lang")).toBe("id");
		expect(src.searchParams.get("theme")).toBe("light");
		expect(frame.getAttribute("referrerpolicy")).toBe("no-referrer");
		expect(frame.getAttribute("sandbox")!.split(" ")).not.toContain("allow-top-navigation");
		expect(dom.document.body.textContent).toContain("Kirim masukan");
		expect(dom.document.body.textContent).toContain("Memuat form…");
		// Report a problem lives here now: GitHub's issues, in a new tab.
		const report = dom.document.querySelector("[data-report-problem]")!;
		expect(report.getAttribute("href")).toMatch(/^https:\/\/github\.com\/[^/]+\/[^/]+\/issues$/);
		expect(report.getAttribute("target")).toBe("_blank");
		expect(report.getAttribute("rel")).toContain("noopener");
		expect(report.textContent).toBe("Atau laporkan masalah di GitHub, secara publik");
	});

	test("its header button is an icon with its name for screen readers and a tooltip", async () => {
		const button = await render();
		expect(button.textContent).toBe("");
		expect(button.getAttribute("aria-label")).toBe("Send feedback: what is confusing, broken or missing");
	});

	test("answers the form, sizes to it, hands over the preview picture when asked, and closes with thanks once sent", async () => {
		const success = spyOn(toast, "success").mockImplementation(() => 0);
		cleanups.push(() => success.mockRestore());
		const { frame, form, say } = await open();

		await say({ data: { bopcutFeedback: 1, type: "ready" } });
		expect(form.postMessage).toHaveBeenLastCalledWith({ bopcutFeedback: 1, type: "hello", canAttachPreview: true }, FEEDBACK_ORIGIN);
		expect(dom.document.body.textContent).not.toContain("Loading the form…");

		await say({ data: { bopcutFeedback: 1, type: "size", height: 612 } });
		expect(frame.style.height).toBe("612px");

		// No project is open here, so the form is told the preview is empty.
		await say({ data: { bopcutFeedback: 1, type: "preview-request" } });
		await act(async () => { await wait(0); });
		expect(form.postMessage).toHaveBeenLastCalledWith({ bopcutFeedback: 1, type: "preview", error: "empty" }, FEEDBACK_ORIGIN);

		// Another site saying "sent" changes nothing.
		await say({ data: { bopcutFeedback: 1, type: "sent", id: 7 }, origin: "https://example.com" });
		expect(dom.document.querySelector("iframe")).not.toBeNull();
		expect(success).not.toHaveBeenCalled();

		await say({ data: { bopcutFeedback: 1, type: "sent", id: 7 } });
		expect(dom.document.querySelector("iframe")).toBeNull();
		expect(success).toHaveBeenCalledWith("Feedback sent (#7). Thank you!");
	});

	test("offers the page in a new tab when the form does not load", async () => {
		await open({ loadTimeoutMs: 20 });
		await act(async () => { await wait(60); });
		expect(dom.document.querySelector("iframe")).toBeNull();
		expect(dom.document.body.textContent).toContain("could not load");
		const link = dom.document.querySelector("a")!;
		expect(link.getAttribute("href")).toBe(feedbackUrl({ locale: "en" }));
		expect(link.getAttribute("target")).toBe("_blank");
		expect(link.getAttribute("rel")).toBe("noopener noreferrer");
	});

	test("stops listening once closed", async () => {
		const { form, say } = await open();
		await act(async () => { [...dom.document.querySelectorAll("button")].find((node) => node.textContent === "Escape")!.click(); });
		await say({ data: { bopcutFeedback: 1, type: "ready" } });
		expect(form.postMessage).not.toHaveBeenCalled();
	});
});
