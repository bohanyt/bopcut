import { describe, expect, test } from "bun:test";
import { withOutlineOpacity } from "@/services/renderer/compositor/outline-opacity";
import type { FrameDescriptor, FramePass, LayerDescriptor } from "@/services/renderer/compositor/types";
import { buildOutlinePasses } from "./outline";

const fullHd = { width: 1920, height: 1080 };
const passes = (effectParams = {}, size = fullHd) => buildOutlinePasses({ effectParams, ...size });

describe("the outline's passes", () => {
	test("rows, then columns, then the clip over the line; none at width 0", () => {
		expect(passes({ width: 0 })).toEqual([]);
		expect(passes({ width: 10, color: "#ff8000", softness: 50 })).toEqual([
			{ shader: "outline-spread", uniforms: { u_columns: 0, u_reach: 11 } },
			{ shader: "outline-spread", uniforms: { u_columns: 1, u_reach: 11 } },
			{ shader: "outline-composite", uniforms: { u_red: 1, u_green: 128 / 255, u_blue: 0, u_width: 10, u_fade: 0.5, u_opacity: 1 } },
		]);
	});

	test("the width follows the frame's short side, and settings out of range are kept within it", () => {
		expect(passes({ width: 10 }, { width: 2160, height: 3840 }).at(-1)?.uniforms.u_width).toBe(20);
		expect(passes({ width: 900 }).at(-1)?.uniforms.u_width).toBe(60);
		expect(passes({ width: "wide", color: "no color", softness: -5 }).at(-1)?.uniforms).toMatchObject({ u_red: 1, u_green: 1, u_blue: 1, u_width: 12, u_fade: 0 });
	});
});

describe("a clip that fades", () => {
	const line = (params = {}) => passes(params) as FramePass[];
	const blur = [{ shader: "gaussian-blur", uniforms: { u_sigma: 4 } }];
	const layer = (opacity: number, effectPassGroups: LayerDescriptor["effectPassGroups"], more: Partial<LayerDescriptor> = {}) =>
		({ textureId: "a", opacity, effectPassGroups, masks: [], ...more }) as unknown as LayerDescriptor;
	const drawn = (item: object) => withOutlineOpacity({ items: [item] } as unknown as FrameDescriptor).items[0] as unknown as LayerDescriptor & { from: LayerDescriptor; to: LayerDescriptor };
	const lineOpacity = ({ effectPassGroups }: Pick<LayerDescriptor, "effectPassGroups">) =>
		effectPassGroups.flat().filter(({ shader }) => shader === "outline-composite").map(({ uniforms }) => uniforms.u_opacity);

	test("is drawn solid, and fades together with its outline; with two, at the last one", () => {
		const faded = drawn({ type: "layer", ...layer(0.3, [line(), blur, line({ width: 4 }), blur]) });
		expect(faded.opacity).toBe(1);
		expect(lineOpacity(faded)).toEqual([1, 0.3]);
		expect(faded.effectPassGroups[1]).toBe(blur as never);
	});

	test("also in the moments of motion blur and in a transition; a layer without an outline stays as it is", () => {
		const moving = drawn({ type: "layer", ...layer(0.5, [line()], { motion: [layer(0.4, [line()]), layer(0.6, [line()])] }) });
		expect(moving.motion?.map((moment) => [moment.opacity, lineOpacity(moment)])).toEqual([[1, [0.4]], [1, [0.6]]]);
		const plain = layer(0.5, [blur]);
		const mixed = drawn({ type: "transition", from: layer(0.2, [line()]), to: plain });
		expect([mixed.from.opacity, lineOpacity(mixed.from)]).toEqual([1, [0.2]]);
		expect(mixed.to).toBe(plain);
	});
});
