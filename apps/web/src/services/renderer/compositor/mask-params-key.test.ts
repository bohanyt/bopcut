import { describe, expect, test } from "bun:test";
import { maskParamsKey } from "./frame-descriptor";

const points = (count: number, offset = 0) => Array.from({ length: count }, (_, i) => ({ x: (i + offset) / count, y: 0.5, inX: 0, inY: 0, outX: 0, outY: 0 }));

describe("mask params in a texture's content hash", () => {
	test("a freeform path is not serialized every frame: the same path array gives the same short key", () => {
		const params = { path: points(2000), closed: true, feather: 4, strokeWidth: 0, inverted: false };
		const key = maskParamsKey(params);
		expect(key.length).toBeLessThan(200);
		expect(maskParamsKey({ ...params })).toBe(key);
	});

	test("an edited path (a new array), or any other changed param, changes the key", () => {
		const path = points(500);
		const params = { path, closed: true, feather: 4 };
		const key = maskParamsKey(params);
		// Editing makes a new array, even when one point moves; equal points in a new array only redraw once.
		const edited = [...path];
		edited[3] = { ...edited[3], x: 0.9 };
		expect(maskParamsKey({ ...params, path: edited })).not.toBe(key);
		expect(maskParamsKey({ ...params, path: points(500) })).not.toBe(key);
		expect(maskParamsKey({ ...params, feather: 5 })).not.toBe(key);
		expect(maskParamsKey({ ...params, path: path.slice(0, 499) })).not.toBe(key);
	});

	test("masks without a path are keyed by all their params, as before", () => {
		const box = { centerX: 0.1, centerY: 0, width: 0.3, height: 0.2, rotation: 0, scale: 1, feather: 0 };
		expect(maskParamsKey(box)).toBe(JSON.stringify(box));
	});
});
