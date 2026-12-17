import { expect, test } from "bun:test";
import { getElementKeyframes, isAnimationPath } from "@/animation";
import { getElementParams } from "@/params/registry";
import type { TimelineElement } from "@/timeline";
import { TEXT_KEYFRAME_KEYS } from "./animatable";

test("every setting of a text with a keyframe button shows its keyframes on the timeline", () => {
	const keyed = getElementParams({ element: { type: "text", params: {} } as unknown as TimelineElement })
		.filter((param) => param.keyframable !== false && (param.type === "number" || param.type === "color")).map(({ key }) => key);
	expect(keyed.filter((key) => !isAnimationPath(key))).toEqual([]);
	expect([...TEXT_KEYFRAME_KEYS].filter((key) => !keyed.includes(key))).toEqual([]);
	const key = { id: "k", time: 0, value: 1, segmentToNext: "linear", tangentMode: "flat" };
	expect(getElementKeyframes({ animations: { fontSize: { keys: [key] } } as never })).toMatchObject([{ id: "k", propertyPath: "fontSize", value: 1 }]);
});
