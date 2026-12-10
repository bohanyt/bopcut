import { afterAll, afterEach, beforeEach, expect, mock, spyOn, test } from "bun:test";
import { Window } from "happy-dom";
import { act, useLayoutEffect, type ReactNode } from "react";
import type { Root } from "react-dom/client";
import { LocaleProvider } from "@/i18n/provider";
import { BackgroundContent } from "./background";
import { EditorCore } from "@/core";
import { cancelInteraction } from "@/editor/cancel-interaction";
import { effectPreviewService } from "@/services/renderer/effect-preview";
import type { TBackground } from "@/project/types";
import { ZERO_MEDIA_TIME } from "@/wasm";

// Radix chooses its layout effect when it is first loaded, and test files load without a document, so
// the popover would never mount its content. React's own effect stands in while this file runs, in the
// copies the popover's portal and presence load.
const radixPopover = Bun.resolveSync("@radix-ui/react-popover", Bun.resolveSync("radix-ui", import.meta.dir));
const radixLayoutEffects = [
	...new Set(
		["@radix-ui/react-portal", "@radix-ui/react-presence"].map((name) =>
			Bun.resolveSync("@radix-ui/react-use-layout-effect", Bun.resolveSync(name, radixPopover)),
		),
	),
];
const radixLayoutEffectExports = await Promise.all(
	radixLayoutEffects.map(async (path) => ({ ...(await import(path)) })),
);
for (const path of radixLayoutEffects) mock.module(path, () => ({ useLayoutEffect }));
afterAll(() => {
	radixLayoutEffects.forEach((path, index) => {
		mock.module(path, () => radixLayoutEffectExports[index]);
	});
});

let dom: Window;
let root: Root;
let restoreGlobals: () => void;

beforeEach(async () => {
	dom = new Window();
	const globals = {
		window: dom,
		document: dom.document,
		Node: dom.Node,
		HTMLElement: dom.HTMLElement,
		HTMLInputElement: dom.HTMLInputElement,
		DOMRect: dom.DOMRect,
		DocumentFragment: dom.DocumentFragment,
		Event: dom.Event,
		CustomEvent: dom.CustomEvent,
		MutationObserver: dom.MutationObserver,
		getComputedStyle: dom.getComputedStyle.bind(dom),
		requestAnimationFrame: dom.requestAnimationFrame.bind(dom),
		ResizeObserver: dom.ResizeObserver,
		IS_REACT_ACT_ENVIRONMENT: true,
	};
	const originals = Object.keys(globals).map(
		(key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)] as const,
	);
	for (const [key, value] of Object.entries(globals)) {
		Object.defineProperty(globalThis, key, {
			configurable: true,
			writable: true,
			value,
		});
	}
	restoreGlobals = () => {
		for (const [key, descriptor] of originals) {
			if (descriptor) Object.defineProperty(globalThis, key, descriptor);
			else Reflect.deleteProperty(globalThis, key);
		}
	};

	const { createRoot } = await import("react-dom/client");
	const container = document.createElement("div");
	document.body.append(container);
	root = createRoot(container);
});

afterEach(async () => {
	try {
		act(() => root.unmount());
		// Radix's focus scope sends its unmount event one task later, while this document still exists.
		await act(() => new Promise((resolve) => setTimeout(resolve, 0)));
		await dom.close();
	} finally {
		restoreGlobals();
		EditorCore.reset();
	}
});

function render(children: ReactNode) {
	act(() => root.render(<LocaleProvider initialLocale="en">{children}</LocaleProvider>));
}

function setupProject(background: TBackground) {
	EditorCore.reset();
	const editor = EditorCore.getInstance();
	editor.save.stop();
	const date = new Date(0);
	editor.project.setActiveProject({
		project: {
			metadata: {
				id: "project",
				name: "Background",
				duration: ZERO_MEDIA_TIME,
				createdAt: date,
				updatedAt: date,
			},
			scenes: [],
			currentSceneId: "scene",
			version: 1,
			settings: {
				fps: { numerator: 30, denominator: 1 },
				canvasSize: { width: 1920, height: 1080 },
				background,
			},
		},
	});
	return editor;
}

function mockPickerRect(target: Element) {
	spyOn(target, "getBoundingClientRect").mockReturnValue({
		left: 0,
		top: 0,
		width: 200,
		height: 200,
		right: 200,
		bottom: 200,
		x: 0,
		y: 0,
		toJSON: () => ({}),
	});
}

function pointer(
	target: EventTarget,
	type: string,
	clientX: number,
	clientY: number,
) {
	target.dispatchEvent(
		new window.PointerEvent(type, {
			bubbles: true,
			cancelable: true,
			pointerId: 1,
			isPrimary: true,
			pointerType: "mouse",
			button: 0,
			buttons: type === "pointerup" ? 0 : 1,
			clientX,
			clientY,
		}),
	);
}

const BLUR = { type: "blur", blurIntensity: 8 } as const;

function stubPreviews() {
	const preview = spyOn(effectPreviewService, "renderPreview").mockImplementation(() => {});
	const ready = spyOn(effectPreviewService, "onPreviewImageReady").mockImplementation(
		({ callback }) => {
			callback();
			return () => {};
		},
	);
	return () => {
		preview.mockRestore();
		ready.mockRestore();
	};
}

/** Opens the custom color popover of the production background panel. */
async function openCustomColorPopover() {
	render(<BackgroundContent />);
	const trigger = document.querySelector<HTMLButtonElement>('button[aria-label="Pick a custom background color"]');
	if (!trigger) throw new Error("Expected the custom background button");
	act(() => trigger.click());
	// The popover listens for outside presses one task after it opens.
	await act(() => new Promise((resolve) => setTimeout(resolve, 0)));
	const dialog = document.querySelector('[role="dialog"]');
	if (!dialog) throw new Error("Expected the custom background popover");
	const saturation = dialog.querySelector("button.touch-none");
	const input = dialog.querySelector<HTMLInputElement>('input[type="text"]');
	if (!saturation || !input) throw new Error("Expected the color area and the color input");
	mockPickerRect(saturation);
	return { saturation, input };
}

function typeInto(input: HTMLInputElement, value: string) {
	const setValue = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value")!.set!;
	setValue.call(input, value);
	input.dispatchEvent(new window.Event("input", { bubbles: true }));
}

test("a color drag in the background popover replaces a blur background with one Undo step", async () => {
	const restorePreviews = stubPreviews();
	const editor = setupProject(BLUR);
	const getBackground = () => editor.project.getActive()!.settings.background;
	try {
		const { saturation } = await openCustomColorPopover();

		act(() => {
			pointer(saturation, "pointerdown", 100, 100);
			pointer(saturation, "pointermove", 160, 40);
			pointer(saturation, "pointermove", 180, 30);
		});
		const previewed = getBackground();
		expect(previewed).toEqual({ type: "color", color: expect.stringMatching(/^#[0-9a-f]{6}$/i) });
		expect(editor.command.canUndo()).toBe(false);

		act(() => pointer(saturation, "pointerup", 180, 30));
		const committed = getBackground();
		expect(committed).toEqual(previewed);
		expect(editor.command.canUndo()).toBe(true);
		expect(document.querySelector('[role="dialog"]')).not.toBeNull();

		act(() => editor.command.undo());
		expect(getBackground()).toEqual(BLUR);
		expect(editor.command.canUndo()).toBe(false);

		act(() => editor.command.redo());
		expect(getBackground()).toEqual(committed);
	} finally {
		restorePreviews();
	}
});

test("a canceled pointer in the background popover puts the blur back without history", async () => {
	const restorePreviews = stubPreviews();
	const editor = setupProject(BLUR);
	const getBackground = () => editor.project.getActive()!.settings.background;
	try {
		const { saturation } = await openCustomColorPopover();

		act(() => {
			pointer(saturation, "pointerdown", 100, 100);
			pointer(saturation, "pointermove", 160, 40);
		});
		expect(getBackground().type).toBe("color");

		act(() => pointer(saturation, "pointercancel", 160, 40));
		expect(getBackground()).toEqual(BLUR);
		expect(editor.command.canUndo()).toBe(false);
	} finally {
		restorePreviews();
	}
});

test("canceling a background color drag restores the color without history", async () => {
	const restorePreviews = stubPreviews();
	const original = { type: "color", color: "#224466" } as const;
	const editor = setupProject(original);
	const getBackground = () => editor.project.getActive()!.settings.background;
	try {
		const { saturation } = await openCustomColorPopover();

		act(() => {
			pointer(saturation, "pointerdown", 100, 100);
			pointer(saturation, "pointermove", 160, 40);
		});
		expect(getBackground()).not.toEqual(original);
		expect(editor.command.canUndo()).toBe(false);

		act(() => {
			expect(cancelInteraction()).toBe(true);
		});
		expect(getBackground()).toEqual(original);
		expect(editor.command.canUndo()).toBe(false);
	} finally {
		restorePreviews();
	}
});

test("over a blur the picker's starting black applies only when typed", async () => {
	const restorePreviews = stubPreviews();
	const editor = setupProject(BLUR);
	const getBackground = () => editor.project.getActive()!.settings.background;
	try {
		const untouched = await openCustomColorPopover();
		act(() => untouched.input.focus());
		act(() => pointer(document.body, "pointerdown", 900, 900));
		expect(getBackground()).toEqual(BLUR);
		expect(editor.command.canUndo()).toBe(false);

		const { input } = await openCustomColorPopover();
		act(() => {
			input.focus();
			// React sees a change only once the text differs, as each key a person presses makes it.
			typeInto(input, "0");
			typeInto(input, "000000");
		});
		act(() => pointer(document.body, "pointerdown", 900, 900));
		expect(getBackground()).toEqual({ type: "color", color: "#000000" });
	} finally {
		restorePreviews();
	}
});

test("pressing outside the focused color input commits the typed color once and closes the popover", async () => {
	const restorePreviews = stubPreviews();
	const editor = setupProject(BLUR);
	const getBackground = () => editor.project.getActive()!.settings.background;
	try {
		const { input } = await openCustomColorPopover();

		act(() => {
			input.focus();
			typeInto(input, "12AB34");
		});
		expect(document.activeElement).toBe(input);
		expect(getBackground()).toEqual(BLUR);

		act(() => pointer(document.body, "pointerdown", 900, 900));
		expect(getBackground()).toEqual({ type: "color", color: "#12AB34" });
		expect(document.querySelector('[role="dialog"]')).toBeNull();

		act(() => editor.command.undo());
		expect(getBackground()).toEqual(BLUR);
		expect(editor.command.canUndo()).toBe(false);

		act(() => editor.command.redo());
		expect(getBackground()).toEqual({ type: "color", color: "#12AB34" });
	} finally {
		restorePreviews();
	}
});
