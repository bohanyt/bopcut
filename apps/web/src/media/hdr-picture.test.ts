import { expect, spyOn, test } from "bun:test";
import { drawFrame } from "./hdr-picture";

test("a frame is drawn as the browser draws it when it is not HDR, and where it cannot be brightened", () => {
	const warn = spyOn(console, "warn").mockImplementation(() => {});
	try {
		const target = { canvas: { width: 4, height: 2 } } as unknown as OffscreenCanvasRenderingContext2D;
		for (const transfer of [null, "hlg", "pq"] as const) {
			const drawnOn: unknown[] = [];
			drawFrame(target, transfer, (context) => drawnOn.push(context));
			expect(drawnOn).toEqual([target]);
		}
		// No WebGL here: said once, not for every frame.
		expect(warn).toHaveBeenCalledTimes(1);
	} finally {
		warn.mockRestore();
	}
});
