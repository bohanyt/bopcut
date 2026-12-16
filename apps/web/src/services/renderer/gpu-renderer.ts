import {
	applyEffectPasses,
	applyMaskFeather as applyMaskFeatherWasm,
	releaseEffectTable,
	uploadEffectTable,
} from "opencut-wasm";
import type { EffectPass, EffectUniformValue } from "@/effects/types";
import { checkGraphicsContext, rendererDevice, rethrowGraphicsFailure } from "./renderer-device";

export const gpuRenderer = {
	applyEffect({
		source,
		width,
		height,
		passes,
	}: {
		source: OffscreenCanvas;
		width: number;
		height: number;
		passes: EffectPass[];
	}): OffscreenCanvas {
		if (passes.length === 0 || rendererDevice.status.state !== "ready") {
			return source;
		}

		// Ids of their own: the preview may hold the same table (wasm-compositor.ts), and these go at once.
		const tables = passes.flatMap(({ table }) => table ?? []);
		try {
			checkGraphicsContext();
			for (const table of tables) uploadEffectTable(`picture:${table.id}`, table.width, table.height, table.depth, table.values);
			try {
				return applyEffectPasses({
					source,
					width,
					height,
					passes: serializeEffectPasses(passes),
				});
			} finally {
				for (const table of tables) releaseEffectTable(`picture:${table.id}`);
			}
		} catch (error) {
			rethrowGraphicsFailure(error);
		}
	},

	applyMaskFeather({
		maskCanvas,
		width,
		height,
		feather,
	}: {
		maskCanvas: OffscreenCanvas;
		width: number;
		height: number;
		feather: number;
	}): OffscreenCanvas {
		checkGraphicsContext();
		return applyMaskFeatherWasm({
			mask: maskCanvas,
			width,
			height,
			feather,
		});
	},
};

function serializeEffectPasses(passes: EffectPass[]) {
	return passes.map((pass) => ({
		shader: pass.shader,
		uniforms: Object.entries(pass.uniforms).map(([name, value]) => ({
			name,
			value: normalizeUniformValue(value),
		})),
		...(pass.table && { table: `picture:${pass.table.id}` }),
	}));
}

function normalizeUniformValue(value: EffectUniformValue): number[] {
	return typeof value === "number" ? [value] : value;
}
