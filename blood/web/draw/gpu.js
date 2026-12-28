// Drawing with the graphics card (WebGPU). The boxes and lines are drawn with the toolkit's shader
// (host/render.js), on the screen or on a texture in between for shapes that lie over texts; texts
// and pictures come out of an atlas (painter.js).
import { gpuShapes } from "../host/render.js";
import { onlyShapes } from "./frame.js";
import { createPainter } from "./painter.js";

const isSoftware = (adapter) =>
	adapter.info?.isFallbackAdapter ?? adapter.isFallbackAdapter ?? false;

/** Null when there is no graphics card to draw with. `onLost` is called when it goes away. */
export async function openGpu(canvases, onLost) {
	const adapter = await navigator.gpu?.requestAdapter();
	// WebGPU without a graphics card is slower than Canvas 2D, and less reliable.
	if (!adapter || isSoftware(adapter)) return null;
	const shapes = await gpuShapes(adapter, onLost);
	const { device, config } = shapes;
	const { format } = config;
	const painter = await createPainter(device, format);
	const contexts = canvases.map((canvas) => canvas.getContext("webgpu"));
	if (contexts.includes(null)) throw Error("The canvas is in use");
	let between = null;

	/** The texture in between, as big as the screen. */
	function textureLike({ width, height }) {
		if (between?.width !== width || between?.height !== height) {
			between?.destroy();
			between = device.createTexture({
				size: [width, height],
				format,
				viewFormats: config.viewFormats,
				usage:
					GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING,
			});
		}
		return between;
	}

	return {
		kind: "WebGPU",
		/** Takes over the canvases. Only now, as an earlier device may still have had them. */
		start() {
			for (const context of contexts) context.configure(config);
		},
		/** `layers` has the levels for each canvas; null leaves that canvas as it is. */
		draw(frame, layers, width, height, scale) {
			const all = layers.flatMap((levels) =>
				(levels ?? []).flatMap((level) => level.ours),
			);
			const { width: w, height: h } = canvases[0];
			painter.prepare(all, w, h, scale);
			layers.forEach((levels, i) => {
				if (!levels) return;
				const screen = contexts[i].getCurrentTexture();
				const view = screen.createView();
				levels.forEach((level, k) => {
					const texture = k ? textureLike(screen) : screen;
					const only = onlyShapes(frame, level.shapes);
					shapes.draw(only, width, height, scale, texture);
					painter.paint(view, k ? texture : null, level.ours, scale);
				});
			});
			return painter.missing;
		},
		/** For the checks: what happens when the graphics card goes away. */
		lose: () => device.destroy(),
		stop: shapes.destroy,
	};
}
