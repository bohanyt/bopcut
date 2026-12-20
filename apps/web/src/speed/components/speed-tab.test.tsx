import { afterEach, beforeEach, expect, mock, test } from "bun:test";
import { Window } from "happy-dom";
import { act } from "react";
import type { Root } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { usePropertyDraft } from "@/components/editor/panels/properties/hooks/use-property-draft";
import { video } from "@/timeline/__tests__/compound-fixtures";
import type { AudioElement, VideoElement } from "@/timeline";

mock.module("@/services/renderer/compositor/wasm-compositor", () => ({ wasmCompositor: {} }));
mock.module("@/services/renderer/gpu-renderer", () => ({
	gpuRenderer: {}, initializeGpuRenderer: async () => {}, isGpuAvailable: () => false,
}));
const { EditorCore } = await import("@/core");
const { SpeedTab } = await import("@/speed/components/speed-tab");

let dom: Window;
let root: Root;
let restoreGlobals: () => void;

beforeEach(async () => {
	dom = new Window();
	const globals = { window: dom, document: dom.document, navigator: dom.navigator, IS_REACT_ACT_ENVIRONMENT: true };
	const originals = Object.keys(globals).map((key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)] as const);
	restoreGlobals = () => {
		for (const [key, descriptor] of originals) {
			if (descriptor) Object.defineProperty(globalThis, key, descriptor);
			else Reflect.deleteProperty(globalThis, key);
		}
	};
	for (const [key, value] of Object.entries(globals)) {
		Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
	}
	const { createRoot } = await import("react-dom/client");
	root = createRoot(dom.document.body.appendChild(dom.document.createElement("div")) as unknown as HTMLElement);
});

afterEach(async () => {
	await act(async () => root.unmount());
	await dom.close();
	restoreGlobals();
	EditorCore.reset();
});

test("scrubbing previews each snapped value once, however many pointer moves land on it", async () => {
	const previews: number[] = [];
	const commits: number[] = [];
	let draft: ReturnType<typeof usePropertyDraft<number>> | undefined;
	const Harness = () => {
		draft = usePropertyDraft({
			displayValue: "1",
			parse: (input) => Math.round(Number(input) * 100) / 100,
			onPreview: (value) => { previews.push(value); },
			onCommit: (value) => { commits.push(value); },
		});
		return null;
	};
	await act(async () => root.render(<Harness />));
	for (const value of [1.001, 1.002, 1.004, 1.011, 1.012, 1.004]) draft!.scrubTo(value);
	expect(previews).toEqual([1, 1.01, 1]);
	draft!.commitScrub();
	expect(commits).toEqual([1]);
	// A new scrub starts fresh: its first value is previewed even when it equals the last one.
	draft!.scrubTo(1);
	expect(previews).toEqual([1, 1.01, 1, 1]);
});

test("a speed slider sits beside the field: each doubling takes the same travel, and keys save the speed", async () => {
	const { fixture } = await import("@/timeline/__tests__/compound-fixtures");
	const { useEditor } = await import("@/editor/use-editor");
	const { toSliderPosition, fromSliderPosition, SLIDER_POSITIONS } = await import("@/params/slider-scale");
	const log = { min: 0.1, max: 5, curve: "log" as const };
	const travel = (from: number, to: number) => toSliderPosition(to, log) - toSliderPosition(from, log);
	expect(Math.abs(travel(0.5, 1) - travel(1, 2))).toBeLessThanOrEqual(1);
	expect(fromSliderPosition(SLIDER_POSITIONS, log)).toBeCloseTo(5, 9);
	expect(toSliderPosition(0.01, log)).toBe(0);

	const editor = EditorCore.getInstance();
	editor.save.stop();
	const scenes = fixture();
	editor.project.setActiveProject({
		project: {
			metadata: { id: "p", name: "p", createdAt: new Date(0), updatedAt: new Date(0) },
			scenes,
			currentSceneId: "main",
			settings: { fps: { numerator: 30, denominator: 1 }, canvasSize: { width: 1920, height: 1080 } },
		} as never,
	});
	editor.scenes.setScenes({ scenes, activeSceneId: "main" });
	const clip = () => editor.scenes.getActiveScene().tracks.main.elements[0] as VideoElement;
	const Panel = () => {
		useEditor((e) => e.scenes.getActiveSceneOrNull());
		return <SpeedTab element={clip()} trackId="t-main" />;
	};
	await act(async () => root.render(<Panel />));
	const slider = dom.document.querySelector("[role=slider]");
	expect(slider?.getAttribute("aria-label")).toBe("Speed");
	expect(slider?.getAttribute("aria-valuetext")).toBe("1x");

	await act(async () => {
		(slider as unknown as HTMLElement).focus();
		slider?.dispatchEvent(new dom.KeyboardEvent("keydown", { key: "End", bubbles: true, cancelable: true }));
	});
	expect(clip().retime?.rate).toBe(5);
	expect(dom.document.querySelector("[role=slider]")?.getAttribute("aria-valuetext")).toBe("5x");
	expect(editor.timeline.isPreviewActive()).toBe(false);

	// Pitch follows speed: on by default; turning it off keeps the clip's own pitch, and back on lets it follow again.
	const pitch = () => dom.document.querySelector("[role=switch]");
	expect(pitch()?.getAttribute("aria-checked")).toBe("true");
	await act(async () => { pitch()?.dispatchEvent(new dom.MouseEvent("click", { bubbles: true })); });
	expect(clip().retime).toEqual({ rate: 5, maintainPitch: true });
	expect(pitch()?.getAttribute("aria-checked")).toBe("false");
	await act(async () => { pitch()?.dispatchEvent(new dom.MouseEvent("click", { bubbles: true })); });
	expect(clip().retime?.maintainPitch).toBe(false);
	expect(pitch()?.getAttribute("aria-checked")).toBe("true");
});

test("the speed field and the pitch switch are named, and the switch shows whether the pitch follows the speed", () => {
	const html = renderToStaticMarkup(<SpeedTab element={video("clip", 0, 2)} trackId="main" />);
	expect(html).toContain('aria-label="Speed"');
	const switchId = /<button[^>]*role="switch"[^>]*id="([^"]+)"|<button[^>]*id="([^"]+)"[^>]*role="switch"/.exec(html);
	const id = switchId?.[1] ?? switchId?.[2];
	expect(id).toBeTruthy();
	expect(html).toContain(`<label for="${id}" class="text-sm">Pitch follows speed</label>`);
	// On by default: a faster clip sounds higher. Off keeps the voice at its own pitch.
	const isOn = (markup: string) => /<button[^>]*role="switch"[^>]*aria-checked="(true|false)"|<button[^>]*aria-checked="(true|false)"[^>]*role="switch"/.exec(markup)?.slice(1).find(Boolean);
	expect(isOn(html)).toBe("true");
	const kept = { ...video("clip", 0, 2), retime: { rate: 2, maintainPitch: true } } as VideoElement;
	expect(isOn(renderToStaticMarkup(<SpeedTab element={kept} trackId="main" />))).toBe("false");
});

test("a locked clip keeps its speed, and the Speed tab says why", async () => {
	const { fixture, getHost } = await import("@/timeline/__tests__/compound-fixtures");
	const { toast } = await import("sonner");
	const { spyOn } = await import("bun:test");
	const editor = EditorCore.getInstance();
	editor.save.stop();
	const scenes = fixture();
	getHost(scenes).tracks.main.elements = [{ ...video("clip", 0, 2), locked: true } as VideoElement];
	editor.project.setActiveProject({
		project: {
			metadata: { id: "p", name: "p", createdAt: new Date(0), updatedAt: new Date(0) },
			scenes,
			currentSceneId: "main",
			settings: { fps: { numerator: 30, denominator: 1 }, canvasSize: { width: 1920, height: 1080 } },
		} as never,
	});
	editor.scenes.setScenes({ scenes, activeSceneId: "main" });
	const clip = () => editor.scenes.getActiveScene().tracks.main.elements[0] as VideoElement;
	const warning = spyOn(toast, "warning");
	try {
		await act(async () => root.render(<SpeedTab element={clip()} trackId="t-main" />));
		const slider = dom.document.querySelector("[role=slider]");
		await act(async () => {
			(slider as unknown as HTMLElement).focus();
			slider?.dispatchEvent(new dom.KeyboardEvent("keydown", { key: "End", bubbles: true, cancelable: true }));
		});
		expect(clip().retime).toBeUndefined();
		expect(warning).toHaveBeenCalledWith("This speed would change or run into a locked clip. Unlock it or make room on the track.");
		expect(editor.command.canUndo()).toBe(false);
		// Reverse gives the clip another source, so it is off too (#1985).
		expect((dom.document.querySelector("[data-speed-reverse]") as unknown as HTMLButtonElement).disabled).toBe(true);
	} finally {
		warning.mockRestore();
	}
});

test("a video clip offers Reverse next to its speed; a sound clip does not (#1985)", async () => {
	const { fixture, getHost } = await import("@/timeline/__tests__/compound-fixtures");
	const editor = EditorCore.getInstance();
	editor.save.stop();
	const scenes = fixture();
	getHost(scenes).tracks.main.elements = [video("clip", 0, 2)];
	editor.project.setActiveProject({
		project: {
			metadata: { id: "p", name: "p", createdAt: new Date(0), updatedAt: new Date(0) },
			scenes,
			currentSceneId: "main",
			settings: { fps: { numerator: 30, denominator: 1 }, canvasSize: { width: 1920, height: 1080 } },
		} as never,
	});
	editor.scenes.setScenes({ scenes, activeSceneId: "main" });
	const clip = editor.scenes.getActiveScene().tracks.main.elements[0] as VideoElement;
	await act(async () => root.render(<SpeedTab element={clip} trackId="t-main" />));
	const button = dom.document.querySelector("[data-speed-reverse]") as unknown as HTMLButtonElement;
	expect(button.textContent).toBe("Reverse");
	expect(button.disabled).toBe(false);
	const sound = { ...clip, type: "audio", sourceType: "upload" } as unknown as AudioElement;
	await act(async () => root.render(<SpeedTab element={sound} trackId="t-main" />));
	expect(dom.document.querySelector("[data-speed-reverse]")).toBeNull();
});
