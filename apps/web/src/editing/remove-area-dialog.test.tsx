import { afterAll, beforeAll, expect, mock, test } from "bun:test";
import { Window } from "happy-dom";
import { act, type ReactNode } from "react";
import { fillFromEdges } from "./remove-area-fill";

// The Radix dialog does not render in happy-dom: a plain stand-in shows its content while open.
const realDialog = { ...(await import("@/components/ui/dialog")) };
const plain = ({ children }: { children?: ReactNode }) => <div>{children}</div>;
mock.module("@/components/ui/dialog", () => ({
	...realDialog,
	Dialog: plain, DialogBody: plain, DialogContent: plain, DialogHeader: plain, DialogTitle: plain, DialogDescription: plain, DialogFooter: plain,
}));
mock.module("@/services/renderer/compositor/wasm-compositor", () => ({ wasmCompositor: {} }));
mock.module("@/services/renderer/gpu-renderer", () => ({ gpuRenderer: {}, initializeGpuRenderer: async () => {}, isGpuAvailable: () => false }));
const { LocaleProvider } = await import("@/i18n/provider");
const { RemoveAreaDialog } = await import("./components/remove-area-dialog");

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

test("a box is drawn over the picture, moved by dragging inside it, and sent in the picture's own pixels", async () => {
	const { createRoot } = await import("react-dom/client");
	const root = createRoot(dom.document.body.appendChild(dom.document.createElement("div")) as never);
	const chosen: unknown[] = [];
	await act(async () => {
		root.render(<LocaleProvider initialLocale="en"><RemoveAreaDialog picture={{ width: 1920, height: 1080 } as ImageBitmap} onCancel={() => {}} onConfirm={(choice) => chosen.push(choice)} /></LocaleProvider>);
	});
	const picture = dom.document.querySelector("[role='application']") as unknown as HTMLElement;
	picture.getBoundingClientRect = () => ({ left: 0, top: 0, width: 480, height: 270, right: 480, bottom: 270, x: 0, y: 0, toJSON() {} });
	const drag = async (...points: [number, number][]) => {
		for (const [index, [x, y]] of [...points, points.at(-1)!].entries()) {
			const type = index === 0 ? "pointerdown" : index === points.length ? "pointerup" : "pointermove";
			await act(async () => { picture.dispatchEvent(new dom.PointerEvent(type, { bubbles: true, clientX: x, clientY: y, pointerId: 1, isPrimary: true, button: 0 }) as never); });
		}
	};
	const remove = [...dom.document.querySelectorAll("button")].find((button) => button.textContent === "Remove") as unknown as HTMLButtonElement;
	expect(remove.disabled).toBe(true);
	// A click is no box.
	await drag([100, 100]);
	expect(remove.disabled).toBe(true);
	await drag([400, 20], [460, 40]);
	expect(remove.disabled).toBe(false);
	// From inside it: the box moves, and stops at the edge of the picture.
	await drag([430, 30], [420, 40]);
	await act(async () => { (dom.document.querySelector("[data-remove-fill='blur']") as unknown as HTMLButtonElement).click(); });
	await act(async () => { remove.click(); });
	await drag([430, 40], [900, 40]);
	await act(async () => { remove.click(); });
	const pixels = (choice: unknown) => { const { area, fill } = choice as { area: Record<string, number>; fill: string }; return [fill, ...Object.values(area).map(Math.round)]; };
	expect(pixels(chosen[0])).toEqual(["blur", 1560, 120, 240, 80]);
	expect(pixels(chosen[1])).toEqual(["blur", 1680, 120, 240, 80]);
	await act(async () => root.unmount());
});

test("the background behind it is looked for when the box is let go, and the dialog says when the camera moves", async () => {
	const { createRoot } = await import("react-dom/client");
	const root = createRoot(dom.document.body.appendChild(dom.document.createElement("div")) as never);
	const asked: { area: number[]; signal: AbortSignal; answer: (steady: boolean) => void; fail: () => void }[] = [];
	const chosen: unknown[] = [];
	let closed = 0;
	const find = (area: { x: number; y: number; width: number; height: number }, signal: AbortSignal) => new Promise<{ picture: ImageBitmap; steady: boolean }>((resolve, reject) => {
		asked.push({ area: Object.values(area).map(Math.round), signal, fail: () => reject(new Error("no")), answer: (steady) => resolve({ steady, picture: { close: () => { closed++; } } as ImageBitmap }) });
	});
	await act(async () => {
		root.render(<LocaleProvider initialLocale="en"><RemoveAreaDialog picture={{ width: 1920, height: 1080 } as ImageBitmap} findBackground={find} onCancel={() => {}} onConfirm={(choice) => chosen.push(choice)} /></LocaleProvider>);
	});
	const picture = dom.document.querySelector("[role='application']") as unknown as HTMLElement;
	picture.getBoundingClientRect = () => ({ left: 0, top: 0, width: 480, height: 270, right: 480, bottom: 270, x: 0, y: 0, toJSON() {} });
	const point = (type: string, x: number, y: number) => act(async () => { picture.dispatchEvent(new dom.PointerEvent(type, { bubbles: true, clientX: x, clientY: y, pointerId: 1, isPrimary: true, button: 0 }) as never); });
	const settle = () => act(async () => { await Bun.sleep(300); });
	const says = () => dom.document.querySelector("[role='status']")?.textContent;
	await act(async () => { (dom.document.querySelector("[data-remove-fill='background']") as unknown as HTMLButtonElement).click(); });
	// No box yet, and then one that is still being drawn: nothing is asked.
	expect(says()).toBe("");
	await point("pointerdown", 100, 50);
	await point("pointermove", 200, 150);
	await settle();
	expect([asked.length, says()]).toEqual([0, ""]);
	await point("pointerup", 200, 150);
	expect(says()).toBe("Looking for the background…");
	await settle();
	expect(asked.map(({ area }) => area)).toEqual([[400, 200, 400, 400]]);
	await act(async () => { asked[0].answer(true); });
	expect(says()).toBe("");
	// The box moves: what was found is let go, and the new place is asked for.
	await point("pointerdown", 150, 100);
	await point("pointermove", 160, 100);
	expect([closed, asked[0].signal.aborted]).toEqual([1, true]);
	await point("pointerup", 160, 100);
	await settle();
	expect(asked[1].area).toEqual([440, 200, 400, 400]);
	await act(async () => { asked[1].answer(false); });
	expect(says()).toContain("The camera seems to move here");
	// Another fill needs none; back again, one that cannot be read says so.
	await act(async () => { (dom.document.querySelector("[data-remove-fill='blur']") as unknown as HTMLButtonElement).click(); });
	expect([dom.document.querySelector("[role='status']"), closed]).toEqual([null, 2]);
	await act(async () => { (dom.document.querySelector("[data-remove-fill='background']") as unknown as HTMLButtonElement).click(); });
	await settle();
	await act(async () => { asked[2].fail(); });
	expect(says()).toContain("could not be read");
	// The box around the whole way needs no following; with the other fills it can.
	const follow = () => dom.document.querySelector("[role='checkbox']") as unknown as HTMLButtonElement | null;
	expect(follow()).toBeNull();
	await act(async () => { (dom.document.querySelector("[data-remove-fill='blur']") as unknown as HTMLButtonElement).click(); });
	await act(async () => { follow()!.click(); });
	expect(dom.document.body.textContent).toContain("The box goes along with what is in it");
	await act(async () => { ([...dom.document.querySelectorAll("button")].find((button) => button.textContent === "Remove") as unknown as HTMLButtonElement).click(); });
	expect(chosen).toMatchObject([{ fill: "blur", follow: true }]);
	await act(async () => root.unmount());
	expect(asked[2].signal.aborted).toBe(true);
});

test("a picture has no other moments, so that fill is not offered", async () => {
	const { createRoot } = await import("react-dom/client");
	const root = createRoot(dom.document.body.appendChild(dom.document.createElement("div")) as never);
	await act(async () => {
		root.render(<LocaleProvider initialLocale="en"><RemoveAreaDialog picture={{ width: 300, height: 200 } as ImageBitmap} onCancel={() => {}} onConfirm={() => {}} /></LocaleProvider>);
	});
	expect([...dom.document.querySelectorAll("[data-remove-fill]")].map((each) => each.getAttribute("data-remove-fill"))).toEqual(["delogo", "blur", "pixelate"]);
	expect(dom.document.querySelector("[role='checkbox']")).toBeNull();
	await act(async () => root.unmount());
});

test("an area filled from its edges takes their colours, the nearer ones more", () => {
	const side = 5;
	const data = new Uint8ClampedArray(side * side * 4).fill(255);
	const at = (x: number, y: number) => data[(y * side + x) * 4];
	for (let y = 0; y < side; y++) for (let x = 0; x < side; x++) data[(y * side + x) * 4] = x === 0 ? 0 : x === side - 1 ? 200 : 100;
	data[(2 * side + 2) * 4] = 7;
	fillFromEdges(data, side, side);
	expect(at(2, 2)).toBe(100);
	expect(at(1, 2)).toBeLessThan(at(2, 2));
	expect(at(3, 2)).toBeGreaterThan(at(2, 2));
	// The edges themselves stay.
	expect([at(0, 2), at(4, 2)]).toEqual([0, 200]);
});
