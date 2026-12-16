import { afterAll, beforeAll, expect, test } from "bun:test";
import { CAMERA_3D_ID } from "@/space3d/camera";
import { shapesProvider } from "./shapes";

// The pictures of the shapes are drawn where there is a page. Another test file may have left a stand-in for one.
const page = Object.getOwnPropertyDescriptor(globalThis, "document");
beforeAll(() => void Reflect.deleteProperty(globalThis, "document"));
afterAll(() => { if (page) Object.defineProperty(globalThis, "document", page); });

test("the shapes list has the shapes, and not a 3D scene's camera, which draws nothing", async () => {
	const { sections } = await shapesProvider.browse({ options: { page: 1, limit: 200 } });
	const ids = sections.flatMap(({ items }) => items.map(({ id }) => id));
	expect(ids.some((id) => id.includes("rectangle"))).toBe(true);
	expect(ids.some((id) => id.includes(CAMERA_3D_ID))).toBe(false);
	expect((await shapesProvider.search({ query: "camera" })).items).toEqual([]);
});
