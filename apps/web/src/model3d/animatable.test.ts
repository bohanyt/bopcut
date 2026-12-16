import { expect, test } from "bun:test";
import { getElementKeyframes } from "@/animation";
import { model3dParams, text3dParams } from "@/params/registry";
import { MODEL_KEYFRAME_KEYS, isModelAnimationPath } from "./animatable";
import { mediaTime } from "@/wasm";

test("the timeline knows every keyframable 3D number and color, and parts", () => {
	const keyframable = [...model3dParams, ...text3dParams].filter((param) => (param.type === "number" || param.type === "color") && param.keyframable !== false).map((param) => param.key);
	expect([...MODEL_KEYFRAME_KEYS].sort()).toEqual([...new Set(keyframable)].sort());
	expect(isModelAnimationPath("part.ArmR.rotationZ")).toBe(true);
	expect(isModelAnimationPath("part.ArmR.spin")).toBe(false);
	const animations = {
		"part.ArmR.rotationZ": { type: "number", keys: [{ id: "a", time: mediaTime({ ticks: 0 }), value: 0 }, { id: "b", time: mediaTime({ ticks: 120000 }), value: -150 }] },
		rotationY: { type: "number", keys: [{ id: "c", time: mediaTime({ ticks: 0 }), value: 30 }] },
	};
	const listed = getElementKeyframes({ animations: animations as never });
	expect(listed.map((key) => key.propertyPath).sort()).toEqual(["part.ArmR.rotationZ", "part.ArmR.rotationZ", "rotationY"]);
});
