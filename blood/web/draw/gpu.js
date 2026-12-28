// Drawing with the graphics card (WebGPU). The toolkit draws the boxes and lines with its own
// shaders; texts and pictures come out of an atlas (painter.js).
//
// The toolkit draws on "a canvas". It gets a stand-in, which hands it the texture we want it to
// draw on: the screen, or a texture in between for shapes that lie over texts.
import { renderer as toolkitRenderer } from "../toolkit/render.js";
import { onlyShapes } from "./frame.js";
import { createPainter } from "./painter.js";

const isSoftware = (adapter) =>
	adapter.info?.isFallbackAdapter ?? adapter.isFallbackAdapter ?? false;

/** Null when there is no graphics card to draw with. `onLost` is called when it goes away. */
export async function openGpu(canvases, onLost) {
	const adapter = await navigator.gpu?.requestAdapter();
	// WebGPU without a graphics card is slower than Canvas 2D, and less reliable.
	if (!adapter || isSoftware(adapter)) return null;
	const target = { texture: null };
	let config = null;
	const context = {
		configure(asked) {
			config = asked;
		},
		getCurrentTexture: () => target.texture,
	};
	const standIn = {
		getContext: (kind) => (kind === "webgpu" ? context : null),
		cloneNode() {
			throw Error("WebGPU did not start");
		},
	};
	const [, drawShapes, stop] = await toolkitRenderer(standIn, onLost);
	const { device, format } = config;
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
					target.texture = k ? textureLike(screen) : screen;
					drawShapes(onlyShapes(frame, level.shapes), width, height, scale);
					painter.paint(view, k ? target.texture : null, level.ours, scale);
				});
			});
			return painter.missing;
		},
		/** For the checks: what happens when the graphics card goes away. */
		lose: () => device.destroy(),
		stop,
	};
}
