// What the program in place of a graphics card keeps by itself, for the check of a long export, in which it grows. Each thing an
// export does with it is done alone, thousands of times and without anything of ours, and the gain is told. Nothing fails here.
//
//   SCRATCH=<a folder outside the repository> node card-run.mjs

import { memoryOf, open, serve, tally } from "./lib.mjs";

const ROUNDS = 3000;
const KINDS = {
	passes: "a pass that fills a picture",
	read: "the same, read back through one buffer",
	canvas: "a 2D canvas sent to it",
	bytes: "the same as bytes",
	group: "a pass with a new group of pictures",
	frame: "a picture for an encoder out of a 2D canvas",
};
const t = tally();
const { server } = await serve();
const { chrome, tab } = await open("long.html", { gpu: true });
try {
	const rounds = (kind, count) =>
		tab.evaluate(
			async ([kind, count]) => {
				const own = (window.own ??= await (async () => {
					const adapter = (await navigator.gpu.requestAdapter()) ?? (await navigator.gpu.requestAdapter({ forceFallbackAdapter: true }));
					const device = await adapter.requestDevice();
					const [width, height] = [640, 360];
					const row = Math.ceil((width * 4) / 256) * 256;
					const texture = device.createTexture({ size: [width, height], format: "rgba8unorm", usage: 31 & ~8 });
					const layout = device.createBindGroupLayout({ entries: [{ binding: 0, visibility: GPUShaderStage.FRAGMENT, texture: {} }] });
					return { device, width, height, row, texture, view: texture.createView(), layout, buffer: device.createBuffer({ size: row * height, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ }), ink: new OffscreenCanvas(width, height).getContext("2d", { willReadFrequently: true }) };
				})());
				const { device, width, height, row, texture, view, layout, buffer, ink } = own;
				for (let i = 0; i < count; i++) {
					if (kind === "frame") {
						ink.fillStyle = `rgb(${i % 256} 90 120)`;
						ink.fillRect(0, 0, width, height);
						new VideoFrame(ink.canvas, { timestamp: 0, alpha: "discard" }).close();
					} else if (kind === "canvas" || kind === "bytes") {
						ink.fillStyle = `rgb(${i % 256} 90 120)`;
						ink.fillRect(0, 0, width, height);
						if (kind === "canvas") device.queue.copyExternalImageToTexture({ source: ink.canvas }, { texture, premultipliedAlpha: true }, [width, height]);
						else device.queue.writeTexture({ texture }, ink.getImageData(0, 0, width, height).data, { bytesPerRow: width * 4 }, [width, height]);
						device.queue.submit([]);
					} else {
						if (kind === "group") device.createBindGroup({ layout, entries: [{ binding: 0, resource: view }] });
						const encoder = device.createCommandEncoder();
						encoder.beginRenderPass({ colorAttachments: [{ view, clearValue: { r: (i % 9) / 9, g: 0, b: 0, a: 1 }, loadOp: "clear", storeOp: "store" }] }).end();
						if (kind === "read") encoder.copyTextureToBuffer({ texture }, { buffer, bytesPerRow: row }, [width, height]);
						device.queue.submit([encoder.finish()]);
						if (kind === "read") {
							await buffer.mapAsync(GPUMapMode.READ);
							buffer.unmap();
						}
					}
					await device.queue.onSubmittedWorkDone();
				}
			},
			[kind, count],
		);
	for (const [kind, name] of Object.entries(KINDS)) {
		await rounds(kind, 200);
		const before = await memoryOf(tab);
		const began = performance.now();
		await rounds(kind, ROUNDS);
		const ms = performance.now() - began;
		const after = await memoryOf(tab);
		t.ok(`${name}: ${((1000 * (after.card - before.card)) / ROUNDS).toFixed(1)} KB a time on the card, ${((1000 * (after.page - before.page)) / ROUNDS).toFixed(1)} in the page (${before.card} to ${after.card} MB after ${ROUNDS}), ${(ms / ROUNDS).toFixed(2)} ms each`);
	}
} catch (e) {
	t.fail(String(e?.stack ?? e).slice(0, 1500));
} finally {
	await chrome.close();
	server.close();
}
console.log(t.failed ? `${t.failed} failed` : "all passed");
process.exit(t.failed ? 1 : 0);
