import { beforeAll, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import path from "node:path";
import { applyAgentEffects } from "@/agent/effects";
import { registerDefaultEffects, effectsRegistry, resolveEffectPasses } from "@/effects";
import { buildDefaultParamValues } from "@/params/registry";
import type { TimelineElement } from "@/timeline";
import { buildBlackWhitePasses, buildMirrorPasses, buildOldFilmPasses, buildPixelatePasses, buildRgbSplitPasses, buildVignettePasses, buildZoomPasses } from "./looks";

const fullHd = { width: 1920, height: 1080 }, vertical4k = { width: 2160, height: 3840 };
const LOOKS = ["vignette", "black-white", "old-film", "rgb-split", "pixelate", "mirror", "zoom"];

beforeAll(registerDefaultEffects);

test("a look with its settings at rest has no pass, so it changes nothing", () => {
	expect(buildVignettePasses({ effectParams: { intensity: 0, size: 100 }, ...fullHd })).toEqual([]);
	expect(buildRgbSplitPasses({ effectParams: { distance: 0, angle: 90 }, ...fullHd })).toEqual([]);
	expect(buildPixelatePasses({ effectParams: { size: 1 }, ...fullHd })).toEqual([]);
	expect(buildOldFilmPasses({ effectParams: { intensity: 0, wear: 0 }, ...fullHd })).toEqual([]);
	expect(buildBlackWhitePasses({ effectParams: { intensity: 0, contrast: 0 }, ...fullHd })).toEqual([]);
});

test("sizes follow the frame's short side, so an export looks like the preview", () => {
	const split = (frame: typeof fullHd, angle = 0) => buildRgbSplitPasses({ effectParams: { distance: 10, angle }, ...frame })[0].uniforms;
	expect(split(fullHd)).toEqual({ u_across: 10, u_down: 0 });
	expect(split(vertical4k)).toEqual({ u_across: 20, u_down: 0 });
	expect(split(fullHd, 90).u_down).toBeCloseTo(10);
	expect(split(fullHd, 90).u_across).toBeCloseTo(0);
	expect(buildPixelatePasses({ effectParams: { size: 24 }, ...fullHd })[0].uniforms).toEqual({ u_size: 24 });
	expect(buildPixelatePasses({ effectParams: { size: 24 }, ...vertical4k })[0].uniforms).toEqual({ u_size: 48 });
	expect(buildOldFilmPasses({ effectParams: {}, ...vertical4k })[0].uniforms.u_unit).toBe(2);
});

test("the vignette reaches further in as its size grows", () => {
	const start = (size: number) => buildVignettePasses({ effectParams: { intensity: 100, size }, ...fullHd })[0].uniforms.u_start;
	expect([0, 50, 100].map(start)).toEqual([1, 0.55, expect.closeTo(0.1)]);
});

test("a zoom glides to its size, slow at both ends, and keeps its point", () => {
	const times = (time: number, effectParams = {}) => buildZoomPasses({ effectParams: { amount: 150, ease: 1, ...effectParams }, ...fullHd, time })[0]?.uniforms.u_times ?? 1;
	expect([0, 0.25, 0.5, 0.75, 1, 9].map((time) => times(time))).toEqual([1, 1.078125, 1.25, 1.421875, 1.5, 1.5]);
	expect(times(0, { ease: 0 })).toBe(1.5);
	expect(times(9, { amount: 100 })).toBe(1);
	expect(buildZoomPasses({ effectParams: { amount: 150, ease: 0, centerX: 20, centerY: 40 }, ...fullHd })[0]).toEqual({ shader: "zoom", uniforms: { u_times: 1.5, u_across: 0.2, u_down: 0.4 } });
});

test("the mirror names the side it keeps", () => {
	const uniforms = (side?: string, position?: number) => buildMirrorPasses({ effectParams: { ...(side && { side }), ...(position !== undefined && { position }) }, ...fullHd })[0].uniforms;
	expect(["left", "right", "top", "bottom", "quarter", "elsewhere"].map((side) => uniforms(side).u_side)).toEqual([0, 1, 2, 3, 4, 0]);
	expect(uniforms("top", 30)).toEqual({ u_side: 2, u_position: 0.3 });
});

test("old film changes 18 times a second and is the same for the same moment", () => {
	const definition = effectsRegistry.get("old-film");
	const at = (time: number) => resolveEffectPasses({ definition, effectParams: buildDefaultParamValues(definition.params), ...fullHd, time })[0].uniforms;
	expect(at(0)).toEqual({ u_faded: 0.8, u_wear: 0.5, u_seed: 0, u_unit: 1 });
	expect([1 / 30, 1 / 18 + 0.001, 10].map((time) => at(time).u_seed)).toEqual([0, 1, 180]);
	expect(at(2.5)).toEqual(at(2.5));
});

test("each look draws with a shader of the renderer that reads exactly these uniforms", () => {
	const pipeline = readFileSync(path.join(import.meta.dir, "../../../../../rust/crates/effects/src/pipeline.rs"), "utf8");
	for (const type of LOOKS) {
		const definition = effectsRegistry.get(type);
		// A zoom has begun after a second.
		const [pass] = resolveEffectPasses({ definition, effectParams: buildDefaultParamValues(definition.params), ...fullHd, time: 1 });
		const constant = new RegExp(`const (\\w+)_SHADER_ID: &str = "${pass.shader}";`).exec(pipeline)?.[1];
		const names = new RegExp(`${constant}_SHADER_ID => Some\\(&\\[([^\\]]*)\\]\\)`).exec(pipeline)?.[1].match(/u_\w+/g) ?? [];
		expect([type, ...[...names].sort()]).toEqual([type, ...Object.keys(pass.uniforms).sort()]);
	}
});

test("agents put them on a clip, and a side that does not exist is refused with the ones that do", () => {
	const clip = { id: "c", type: "video", name: "Clip", params: {} } as unknown as TimelineElement;
	const effects = (given: unknown) => (applyAgentEffects(clip, given, { label: "Clip" }) as unknown as { effects: { type: string; params: unknown }[] }).effects.map(({ type, params }) => ({ type, params }));
	expect(effects(LOOKS.map((type) => ({ type }))).map(({ type }) => type)).toEqual(LOOKS);
	expect(effects([{ type: "mirror", params: { side: "quarter" } }])).toEqual([{ type: "mirror", params: { side: "quarter", position: 50 } }]);
	expect(() => effects([{ type: "mirror", params: { side: "middle" } }])).toThrow("one of left, right, top, bottom, quarter");
});
