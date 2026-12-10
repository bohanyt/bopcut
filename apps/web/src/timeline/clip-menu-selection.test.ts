import { describe, expect, test } from "bun:test";
import { EditorCore } from "@/core";
import type { ElementRef } from "@/timeline/types";
import { selectClipForMenu } from "./clip-menu-selection";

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

	test("with the editor's own selection, an already selected clip wakes no listener", () => {
		const editor = EditorCore.getInstance();
		try {
			editor.selection.setSelectedElements({ elements: [a, b] });
			let calls = 0;
			const stop = editor.selection.subscribe(() => { calls += 1; });
			selectClipForMenu(editor.selection, b);
			expect(calls).toBe(0);
			selectClipForMenu(editor.selection, title);
			expect(editor.selection.getSelectedElements()).toEqual([title]);
			expect(calls).toBe(1);
			stop();
		} finally {
			EditorCore.reset();
		}
	});
});
