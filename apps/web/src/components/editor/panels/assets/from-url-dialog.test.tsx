import { afterAll, beforeAll, expect, mock, spyOn, test } from "bun:test";
import { Window } from "happy-dom";
import { act, type ReactNode } from "react";

// The Radix dialog does not render in happy-dom: a plain stand-in shows its content while open, with a
// button standing in for Escape and the close button, and keeps what the content does with a click beside it.
let interactOutside: ((event: { preventDefault: () => void }) => void) | undefined;
const realDialog = { ...(await import("@/components/ui/dialog")) };
const plain = ({ children }: { children?: ReactNode }) => <div>{children}</div>;
mock.module("@/components/ui/dialog", () => ({
	...realDialog,
	Dialog: ({ open, onOpenChange, children }: { open: boolean; onOpenChange: (open: boolean) => void; children?: ReactNode }) => (open ? (
		<div>
			<button type="button" onClick={() => onOpenChange(false)}>Escape</button>
			{children}
		</div>
	) : null),
	DialogContent: ({ children, onInteractOutside }: { children?: ReactNode; onInteractOutside?: (event: { preventDefault: () => void }) => void }) => {
		interactOutside = onInteractOutside;
		return <div>{children}</div>;
	},
	DialogBody: plain, DialogHeader: plain, DialogFooter: plain, DialogTitle: plain, DialogDescription: plain,
}));
mock.module("@/services/renderer/compositor/wasm-compositor", () => ({ wasmCompositor: {} }));
mock.module("@/services/renderer/gpu-renderer", () => ({ gpuRenderer: {}, initializeGpuRenderer: async () => {}, isGpuAvailable: () => false }));
const { EditorCore } = await import("@/core");
const { LocaleProvider } = await import("@/i18n/provider");
const { FromUrlDialog } = await import("./from-url-dialog");

const dom = new Window({ url: "http://127.0.0.1:3000/" });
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

const button = (label: string) => [...dom.document.querySelectorAll("button")].find((node) => node.textContent?.trim() === label) as unknown as HTMLButtonElement | undefined;
function type(id: string, value: string) {
	const input = dom.document.getElementById(id) as unknown as HTMLInputElement;
	Object.getOwnPropertyDescriptor(dom.HTMLInputElement.prototype, "value")!.set!.call(input, value);
	input.dispatchEvent(new dom.Event("input", { bubbles: true }) as never);
}

/** A retrieval that never answers: it ends only when its request is aborted. */
function stalledFetch() {
	const signals: AbortSignal[] = [];
	const spy = spyOn(globalThis, "fetch").mockImplementation(((_url: string, init?: RequestInit) => {
		const signal = init?.signal as AbortSignal;
		signals.push(signal);
		return new Promise((_resolve, reject) => signal.addEventListener("abort", () => reject(new DOMException("The operation was aborted.", "AbortError"))));
	}) as never);
	return { signals, restore: () => spy.mockRestore() };
}

async function startFetch() {
	const editor = EditorCore.getInstance();
	editor.save.stop();
	const session = spyOn(editor.media, "startImport").mockReturnValue({ projectId: "p", signal: new AbortController().signal });
	const closed: boolean[] = [];
	const onFiles = mock(() => {});
	const { createRoot } = await import("react-dom/client");
	const root = createRoot(dom.document.body.appendChild(dom.document.createElement("div")) as never);
	await act(async () => {
		root.render(<LocaleProvider initialLocale="en"><FromUrlDialog open onOpenChange={(open) => closed.push(open)} onFiles={onFiles} /></LocaleProvider>);
	});
	await act(async () => {
		type("from-url-link", "https://example.com/video");
		type("from-url-start", "0");
		type("from-url-end", "10");
	});
	await act(async () => { button("Add")!.click(); });
	return { root, closed, onFiles, restore: () => session.mockRestore() };
}

test("Cancel stops a fetch that is running, closes the dialog and leaves the form ready again", async () => {
	const fetches = stalledFetch();
	const { root, closed, onFiles, restore } = await startFetch();
	try {
		expect(fetches.signals).toHaveLength(1);
		expect(button("Fetching…") ?? button("Fetching...")).toBeDefined();
		expect(button("Cancel")!.disabled).toBe(false);
		// A click beside the dialog does not throw the fetch away.
		const preventDefault = mock(() => {});
		interactOutside?.({ preventDefault });
		expect(preventDefault).toHaveBeenCalled();

		await act(async () => { button("Cancel")!.click(); });
		expect(fetches.signals[0].aborted).toBe(true);
		expect(closed).toEqual([false]);
		expect(button("Add")!.disabled).toBe(false);
		expect(dom.document.querySelector('[role="alert"]')).toBeNull();
		expect(onFiles).not.toHaveBeenCalled();
		// Not fetching: a click beside the dialog may close it.
		const idle = mock(() => {});
		interactOutside?.({ preventDefault: idle });
		expect(idle).not.toHaveBeenCalled();
	} finally {
		await act(async () => { root.unmount(); });
		restore();
		fetches.restore();
	}
});

test("Escape or the close button stop the fetch too, and so does leaving the editor", async () => {
	const fetches = stalledFetch();
	const first = await startFetch();
	try {
		await act(async () => { button("Escape")!.click(); });
		expect(fetches.signals[0].aborted).toBe(true);
		expect(first.closed).toEqual([false]);
	} finally {
		await act(async () => { first.root.unmount(); });
		first.restore();
	}
	const second = await startFetch();
	try {
		expect(fetches.signals[1].aborted).toBe(false);
	} finally {
		await act(async () => { second.root.unmount(); });
		second.restore();
		fetches.restore();
	}
	expect(fetches.signals[1].aborted).toBe(true);
});
