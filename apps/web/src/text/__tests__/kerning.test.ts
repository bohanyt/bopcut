import { expect, test } from "bun:test";
import { setCanvasLetterSpacing } from "../layout";
import { buildTextLayoutParamsFromElement } from "../measure-element";
import { resolveTextLayout } from "../primitives";
import type { TextElement } from "@/timeline";

test("kerning can be turned off: the element's setting reaches the layout and the canvas", () => {
	const element = (params: Record<string, unknown>) => ({ type: "text", params: { content: "AV", fontSize: 10, ...params } }) as unknown as TextElement;
	expect(buildTextLayoutParamsFromElement({ element: element({ fontKerning: "none" }) }).kerning).toBe(false);
	expect(buildTextLayoutParamsFromElement({ element: element({}) }).kerning).toBe(true);
	const layout = resolveTextLayout({ text: buildTextLayoutParamsFromElement({ element: element({ fontKerning: "none" }) }), canvasHeight: 1080 });
	expect(layout.kerning).toBe(false);
	const ctx = { letterSpacing: "0px", fontKerning: "auto" } as unknown as CanvasRenderingContext2D;
	setCanvasLetterSpacing({ ctx, letterSpacingPx: 2, kerning: false });
	expect([ctx.letterSpacing, ctx.fontKerning]).toEqual(["2px", "none"]);
	setCanvasLetterSpacing({ ctx, letterSpacingPx: 0 });
	expect(ctx.fontKerning).toBe("normal");
});
