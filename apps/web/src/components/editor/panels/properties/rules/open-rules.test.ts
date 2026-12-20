import { afterEach, expect, mock, test } from "bun:test";
import { usePhoneSheet } from "@/components/editor/phone-sheet";
import { getElementParams } from "@/params/registry";
import type { TimelineElement } from "@/timeline";
import { usePropertiesStore } from "../stores/properties-store";
import { useRulesPanelStore } from "../stores/rules-panel-store";

mock.module("@/services/renderer/compositor/wasm-compositor", () => ({ wasmCompositor: {} }));
mock.module("@/services/renderer/gpu-renderer", () => ({ gpuRenderer: {}, initializeGpuRenderer: async () => {}, isGpuAvailable: () => false }));
const { CAPTION_WORD_GROUPS, MODEL3D_GROUPS, TEXT3D_GROUPS, TEXT_GROUPS, TRANSFORM_GROUPS } = await import("../registry");
const { rowKeys } = await import("../components/element-params-tab");
const { openRules, partWith, ruledProperty } = await import("./open-rules");

const [properties, rules, sheet] = [usePropertiesStore.getState(), useRulesPanelStore.getState(), usePhoneSheet.getState()];
afterEach(() => {
	usePropertiesStore.setState(properties, true);
	useRulesPanelStore.setState(rules, true);
	usePhoneSheet.setState(sheet, true);
});

const clip = (type: string, rest: object = {}) => ({ id: "c", type, name: "c", startTime: 0, duration: 1000, params: {}, ...rest }) as unknown as TimelineElement;
const ref = (propertyPath: string, elementId = "c") => ({ trackId: "t", elementId, propertyPath, keyframeId: propertyPath });

test("each number that can move by itself is looked for in the part of Properties that shows it", () => {
	const shown = Object.fromEntries(Object.entries({ transform: TRANSFORM_GROUPS, text: [...TEXT_GROUPS, ...CAPTION_WORD_GROUPS], text3d: TEXT3D_GROUPS, model3d: MODEL3D_GROUPS })
		.map(([part, groups]) => [part, new Set(groups.flatMap((group) => group.rows.flatMap(rowKeys)))]));
	for (const element of [clip("text"), clip("image")]) {
		const numbers = getElementParams({ element }).filter((param) => param.type === "number" && param.keyframable !== false && param.key !== "typewriter");
		expect(numbers.length).toBeGreaterThan(5);
		for (const { key } of numbers) expect([key, shown[partWith(element, key)!]?.has(key)]).toEqual([key, true]);
	}
	expect([
		partWith(clip("audio"), "volume"), partWith(clip("video"), "effects.e.params.intensity"), partWith(clip("effect"), "params.intensity"),
		partWith(clip("graphic"), "params.radius"), partWith(clip("video"), "masks.m.params.centerX"), partWith(clip("text"), "typewriter"),
	]).toEqual(["audio", "effects", "effects", "graphic", "masks", undefined]);
});

test("a keyframe's menu leads to its property; X and Y together count as one, and several others do not", () => {
	const image = clip("image");
	const [x, y] = [ref("transform.positionX"), ref("transform.positionY")];
	expect(ruledProperty(image, [x])).toBe("transform.positionX");
	expect(ruledProperty(image, [x, y, { ...x, keyframeId: "other" }])).toBe("transform.positionX");
	expect(ruledProperty(image, [x, ref("opacity")])).toBeUndefined();
	expect(ruledProperty(image, [x, y, ref("opacity")])).toBeUndefined();
	expect(ruledProperty(image, [x, ref("transform.positionX", "another")])).toBeUndefined();
	// The typing of a text has no field with the button.
	expect(ruledProperty(clip("text"), [ref("typewriter")])).toBeUndefined();
	expect(ruledProperty(undefined, [x])).toBeUndefined();
});

test("opening it selects the clip and its mask, shows the part, and on a phone the sheet", () => {
	const selection = { setSelectedElements: mock(() => {}), setActiveMask: mock(() => {}) };
	const element = clip("video");
	const open = (path: string, phone: boolean) => openRules({ editor: { selection } as never, trackId: "t", element, path, phone });
	open("opacity", false);
	expect(selection.setSelectedElements).toHaveBeenCalledWith({ elements: [{ trackId: "t", elementId: "c" }] });
	expect(selection.setActiveMask).not.toHaveBeenCalled();
	expect(usePropertiesStore.getState().activeTabPerType.video).toBe("transform");
	expect(useRulesPanelStore.getState().wanted).toMatchObject({ elementId: "c", path: "opacity" });
	expect(usePhoneSheet.getState().sheet).toBeNull();
	open("masks.m.params.width", true);
	expect(selection.setActiveMask).toHaveBeenCalledWith({ elementId: "c", maskId: "m" });
	expect(usePropertiesStore.getState().activeTabPerType.video).toBe("masks");
	expect(usePhoneSheet.getState().sheet).toBe("properties");
});
