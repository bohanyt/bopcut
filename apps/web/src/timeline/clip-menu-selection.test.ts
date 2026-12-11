import { describe, expect, test } from "bun:test";
import type { EditorCore } from "@/core";
import { SelectionManager } from "@/core/managers/selection-manager";
import type { ElementRef } from "@/timeline/types";
import { selectClipForMenu, selectClipOnMenuOpen } from "./clip-menu-selection";

/** The selection a menu sees, as the editor keeps it. */
function selection(...elements: ElementRef[]) {
	let selected = elements;
	return {
		getSelectedElements: () => selected,
		setSelectedElements: ({ elements }: { elements: ElementRef[] }) => { selected = elements; },
	};
}

const a = { trackId: "main", elementId: "a" };
const b = { trackId: "main", elementId: "b" };
const title = { trackId: "text", elementId: "title" };

describe("a clip's menu acts on that clip", () => {
	test("opening it on a clip that is not selected selects that clip alone", () => {
		const held = selection(a, title);
		selectClipForMenu(held, b);
		expect(held.getSelectedElements()).toEqual([b]);
	});

	test("with nothing selected, it selects the clip", () => {
		const held = selection();
		selectClipForMenu(held, a);
		expect(held.getSelectedElements()).toEqual([a]);
	});

	test("opening it on a selected clip keeps the whole selection", () => {
		const held = selection(a, title);
		selectClipForMenu(held, title);
		expect(held.getSelectedElements()).toEqual([a, title]);
	});

	test("a clip with the same id on another track is another clip", () => {
		const held = selection({ trackId: "overlay", elementId: "a" });
		selectClipForMenu(held, a);
		expect(held.getSelectedElements()).toEqual([a]);
	});

	test("with the editor's selection, an already selected clip wakes no listener", () => {
		const editorSelection = new SelectionManager({} as EditorCore);
		editorSelection.setSelectedElements({ elements: [a, b] });
		let calls = 0;
		editorSelection.subscribe(() => { calls += 1; });
		selectClipForMenu(editorSelection, b);
		expect(calls).toBe(0);
		selectClipForMenu(editorSelection, title);
		expect(editorSelection.getSelectedElements()).toEqual([title]);
		expect(calls).toBe(1);
	});

	test("keyframes selected on a selected clip are let go, so Cut, Copy and Delete act on the clip", () => {
		const editorSelection = new SelectionManager({} as EditorCore);
		editorSelection.setSelectedElements({ elements: [a] });
		editorSelection.setSelectedKeyframes({ keyframes: [{ ...a, propertyPath: "opacity" as never, keyframeId: "k" }] });
		expect(editorSelection.getActiveSelectionKind()).toBe("keyframes");
		selectClipForMenu(editorSelection, a);
		expect(editorSelection.getActiveSelectionKind()).toBe("elements");
		expect(editorSelection.getSelectedElements()).toEqual([a]);
	});
});

describe("the menu's open change", () => {
	test("opening selects the clip", () => {
		const held = selection(a);
		selectClipOnMenuOpen({ open: true, forKeyframes: false, selection: held, ref: b });
		expect(held.getSelectedElements()).toEqual([b]);
	});

	test("closing leaves the selection", () => {
		const held = selection(a);
		selectClipOnMenuOpen({ open: false, forKeyframes: false, selection: held, ref: b });
		expect(held.getSelectedElements()).toEqual([a]);
	});

	test("a keyframe mark's menu keeps the keyframe selection: the clip is not selected", () => {
		const editorSelection = new SelectionManager({} as EditorCore);
		const keyframe = { ...b, propertyPath: "opacity" as never, keyframeId: "k1" };
		editorSelection.setSelectedKeyframes({ keyframes: [keyframe], anchorKeyframe: keyframe });
		selectClipOnMenuOpen({ open: true, forKeyframes: true, selection: editorSelection, ref: b });
		expect(editorSelection.getSelectedKeyframes()).toEqual([keyframe]);
		selectClipOnMenuOpen({ open: true, forKeyframes: false, selection: editorSelection, ref: b });
		expect(editorSelection.getSelectedKeyframes()).toEqual([]);
	});
});
