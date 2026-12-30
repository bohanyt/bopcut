// Draws a Lottie animation at a moment, as large as it is wanted, so it stays sharp. The moment comes from the clip:
// nothing here has a clock.
import { lottieFacts, mayBeLottie } from "./lottie-facts.js";

/** No side is drawn larger than this. */
export const LARGEST_SIDE = 2048;

let player = null;
/** Its WebAssembly lies beside it. Without this address the package would ask another host. */
const load = () =>
	(player ??= import("./lottie-player.js").then(({ DotLottie }) => {
		DotLottie.setWasmUrl(new URL("dotlottie-player.wasm", import.meta.resolve("@lottiefiles/dotlottie-web")).href);
		return DotLottie;
	}));

/** The animation in these bytes, or null when they are none. Fails when it is one that can't be drawn. */
export async function openLottie(bytes) {
	const facts = mayBeLottie(bytes) ? await lottieFacts(bytes) : null;
	if (!facts) return null;
	const DotLottie = await load().catch((error) => {
		player = null;
		throw error;
	});
	const canvas = new OffscreenCanvas(16, 16);
	const data = bytes[0] === 0x50 ? bytes.slice().buffer : new TextDecoder().decode(bytes);
	const drawn = new DotLottie({ canvas, data, autoplay: false, loop: false, renderConfig: { autoResize: false, freezeOnOffscreen: false } });
	try {
		await new Promise((done, fail) => {
			drawn.addEventListener("load", done);
			drawn.addEventListener("loadError", ({ error }) => fail(error ?? Error("it can't be drawn")));
		});
	} catch (error) {
		drawn.destroy();
		throw error;
	}
	return {
		...facts,
		/** The picture at a moment of an animation that goes round and round. The canvas is the same each time. */
		draw(seconds, width, height) {
			if (canvas.width !== width || canvas.height !== height) {
				canvas.width = width;
				canvas.height = height;
				drawn.resize();
			}
			const at = ((seconds % facts.seconds) + facts.seconds) % facts.seconds;
			drawn.setFrame((at / facts.seconds) * drawn.totalFrames);
			return canvas;
		},
		close: () => drawn.destroy(),
	};
}

/** One picture of it, from its middle, for a list of files. Null when the file is no animation. */
export async function middleOf(blob) {
	if (!mayBeLottie(new Uint8Array(await blob.slice(0, 64).arrayBuffer()))) return null;
	const one = await openLottie(new Uint8Array(await blob.arrayBuffer()));
	if (!one) return null;
	const share = Math.min(1, 512 / Math.max(one.width, one.height));
	const picture = await createImageBitmap(one.draw(one.seconds / 2, Math.max(1, Math.round(one.width * share)), Math.max(1, Math.round(one.height * share))));
	one.close();
	return picture;
}
