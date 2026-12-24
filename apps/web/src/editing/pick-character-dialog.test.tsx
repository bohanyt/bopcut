import { afterAll, beforeAll, expect, mock, test } from "bun:test";
import { Window } from "happy-dom";
import { act, type ReactNode, useEffect, useState } from "react";

// The Radix dialog does not render in happy-dom: a plain stand-in shows its content while open.
const realDialog = { ...(await import("@/components/ui/dialog")) };
const plain = ({ children }: { children?: ReactNode }) => <div>{children}</div>;
/** The real one puts its content in the page a moment later than the dialog itself. */
function Late({ children }: { children?: ReactNode }) {
	const [there, setThere] = useState(false);
	useEffect(() => setThere(true), []);
	return there && <div>{children}</div>;
}
mock.module("@/components/ui/dialog", () => ({
	...realDialog,
	Dialog: plain, DialogBody: plain, DialogContent: Late, DialogHeader: plain, DialogTitle: plain, DialogDescription: plain, DialogFooter: plain,
}));
mock.module("@/services/renderer/compositor/wasm-compositor", () => ({ wasmCompositor: {} }));
mock.module("@/services/renderer/gpu-renderer", () => ({ gpuRenderer: {}, initializeGpuRenderer: async () => {}, isGpuAvailable: () => false }));
const { LocaleProvider } = await import("@/i18n/provider");
const { PickCharacterDialog } = await import("./components/pick-character-dialog");

const dom = new Window();
const globals = { window: dom, document: dom.document, navigator: dom.navigator, Node: dom.Node, HTMLElement: dom.HTMLElement, IS_REACT_ACT_ENVIRONMENT: true };
const originals = Object.keys(globals).map((key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)] as const);
beforeAll(() => {
	for (const [key, value] of Object.entries(globals)) Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
});
afterAll(async () => {
	mock.module("@/components/ui/dialog", () => realDialog);
	await dom.close();
	for (const [key, descriptor] of originals) {
		if (descriptor) Object.defineProperty(globalThis, key, descriptor);
		else delete (globalThis as Record<string, unknown>)[key];
	}
});

test("the picture shows, and a box around a character is sent in fractions of the picture, and one too small is not", async () => {
	const { createRoot } = await import("react-dom/client");
	const root = createRoot(dom.document.body.appendChild(dom.document.createElement("div")) as never);
	const chosen: unknown[] = [], drawn: unknown[] = [], bitmap = { width: 1920, height: 1080 } as ImageBitmap;
	const canvas = dom.HTMLCanvasElement.prototype, { getContext } = canvas;
	canvas.getContext = (() => ({ drawImage: (image: unknown) => drawn.push(image) })) as never;
	await act(async () => {
		root.render(<LocaleProvider initialLocale="en"><PickCharacterDialog picture={bitmap} onCancel={() => {}} onConfirm={(box) => chosen.push(box)} /></LocaleProvider>);
	});
	// Other test files share the class.
	canvas.getContext = getContext;
	expect(drawn).toEqual([bitmap]);
	const picture = dom.document.querySelector("[role='application']") as unknown as HTMLElement;
	picture.getBoundingClientRect = () => ({ left: 0, top: 0, width: 400, height: 200, right: 400, bottom: 200, x: 0, y: 0, toJSON() {} });
	const drag = async (from: [number, number], to: [number, number]) => {
		for (const [type, [x, y]] of [["pointerdown", from], ["pointermove", to], ["pointerup", to]] as const) {
			await act(async () => { picture.dispatchEvent(new dom.PointerEvent(type, { bubbles: true, clientX: x, clientY: y, pointerId: 1, isPrimary: true, button: 0 }) as never); });
		}
	};
	const cut = [...dom.document.querySelectorAll("button")].find((button) => button.textContent === "Cut out") as unknown as HTMLButtonElement;
	await drag([100, 50], [104, 150]);
	expect(cut.disabled).toBe(true);
	await drag([100, 50], [200, 150]);
	expect(cut.disabled).toBe(false);
	await act(async () => { cut.click(); });
	expect(chosen).toEqual([{ x: 0.25, y: 0.25, width: 0.25, height: 0.5 }]);
	await act(async () => root.unmount());
});
