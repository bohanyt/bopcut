// The page that measures where the edge of a cutout lies: the same films with their cutouts and with the whole picture,
// a white shape on black over a green background.

import { address, goesOn, limited } from "./readers.js";
import { openFilm, Show } from "../../web/sources/show.js";

const report = { ready: false };
window.check = report;
const pause = (ms) => new Promise((done) => setTimeout(done, ms));
const [WIDTH, HEIGHT] = [640, 360];

// The canvas is read by copying its texture, right after it was drawn.
let device = null;
const { configure } = GPUCanvasContext.prototype;
GPUCanvasContext.prototype.configure = function (settings) {
	device = settings.device;
	return configure.call(this, { ...settings, usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.COPY_SRC });
};
async function shown(canvas) {
	const texture = canvas.getContext("webgpu").getCurrentTexture();
	const { width, height, format } = texture;
	const row = Math.ceil((width * 4) / 256) * 256;
	const buffer = device.createBuffer({ size: row * height, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ });
	const encoder = device.createCommandEncoder();
	encoder.copyTextureToBuffer({ texture }, { buffer, bytesPerRow: row }, [width, height]);
	device.queue.submit([encoder.finish()]);
	await buffer.mapAsync(GPUMapMode.READ);
	const data = new Uint8Array(buffer.getMappedRange()).slice();
	buffer.destroy();
	return { width, height, row, blue: format.startsWith("bgra") ? 0 : 2, data };
}
function pixelsOf(image) {
	const { width, height } = image;
	const ink = new OffscreenCanvas(width, height).getContext("2d");
	ink.drawImage(image, 0, 0);
	image.close();
	return { width, height, row: width * 4, blue: 2, data: ink.getImageData(0, 0, width, height).data };
}

/** A picture half as wide and high: with fewer points a corner is rounder, and that is no fault of the preview. */
function halved({ width, height, row, blue, data }) {
	const [w, h] = [width / 2, height / 2];
	const out = new Uint8Array(w * h * 4);
	for (let y = 0; y < h; y++)
		for (let x = 0; x < w; x++)
			for (let k = 0; k < 4; k++) {
				const i = y * 2 * row + x * 8 + k;
				out[(y * w + x) * 4 + k] = Math.round((data[i] + data[i + 4] + data[i + row] + data[i + row + 4]) / 4);
			}
	return { width: w, height: h, row: w * 4, blue, data: out };
}

/** How much of the shape each point has: by the picture where all of it shows, and by what a cutout keeps of it. */
const ofPicture = ({ data, blue }) => (i) => data[i + blue] / 255;
const ofCutout = ({ data, blue }) => (i) => 1 - (data[i + 1] - data[i + blue]) / 255;

/** Where a line of points goes through one half, along each row and each column, in pixels of the film. */
function edgeOf(picture, much) {
	const { width, height, row } = picture;
	const out = [];
	const line = (count, at, point) => {
		let before = much(at(0));
		for (let i = 1; i < count; i++) {
			const now = much(at(i));
			if (before < 0.5 !== now < 0.5) out.push(point(i - 0.5 + (0.5 - before) / (now - before)));
			before = now;
		}
	};
	const [sx, sy] = [WIDTH / width, HEIGHT / height];
	for (let y = 0; y < height; y++) line(width, (x) => y * row + x * 4, (x) => [x * sx, (y + 0.5) * sy]);
	for (let x = 0; x < width; x++) line(height, (y) => y * row + x * 4, (y) => [(x + 0.5) * sx, y * sy]);
	return out;
}
/** How far the points of one edge are at most from the line of another one, both ways, and the mean. */
function apart(one, other) {
	const far = [];
	for (const [from, to] of [[one, other], [other, one]])
		for (const [x, y] of from) {
			let best = Infinity;
			const near = to.filter(([a, b]) => Math.abs(a - x) < 6 && Math.abs(b - y) < 6);
			for (const a of near)
				for (const b of near) {
					const [dx, dy] = [b[0] - a[0], b[1] - a[1]];
					const long = dx * dx + dy * dy;
					if (long > 8) continue;
					const along = long ? Math.max(0, Math.min(1, ((x - a[0]) * dx + (y - a[1]) * dy) / long)) : 0;
					best = Math.min(best, Math.hypot(a[0] + along * dx - x, a[1] + along * dy - y));
				}
			far.push(Math.min(best, 99));
		}
	return { points: one.length, most: far.length ? Math.max(...far) : 99, mean: far.reduce((sum, d) => sum + d, 0) / Math.max(1, far.length) };
}
const boxOf = (edge) => (edge.length ? [Math.min(...edge.map((p) => p[0])), Math.min(...edge.map((p) => p[1])), Math.max(...edge.map((p) => p[0])), Math.max(...edge.map((p) => p[1]))] : null);

/** The edges at these seconds of a film with cutouts, `cut`, and the same one without, `whole`: exact and in a preview at half size. */
report.edges = ({ cut, whole, files, times }) =>
	limited(
		(async () => {
			const { instance } = await WebAssembly.instantiateStreaming(fetch("/scratch/core.wasm"), {});
			instance.exports._initialize?.();
			const canvas = Object.assign(document.createElement("canvas"), { width: WIDTH, height: HEIGHT });
			let [last, came] = [null, 0];
			const films = { cut: openFilm(instance.exports, cut, { files }), whole: openFilm(instance.exports, whole, { files }) };
			const told = ({ kind }) => {
				if (kind !== "picture") return;
				last = shown(canvas);
				came = performance.now();
			};
			const show = await Show.open({ canvas, film: films.cut, address, told });
			show.quality = "half";
			const notes = [];
			const out = [];
			for (const seconds of times) {
				goesOn();
				const pictures = pixelsOf(await show.still({ seconds, film: films.whole, notes }));
				const stills = pixelsOf(await show.still({ seconds, notes }));
				const [picture, exact] = [edgeOf(...withPart(pictures, ofPicture)), edgeOf(...withPart(stills, ofCutout))];
				last = null;
				show.at(seconds);
				// Until nothing new came for a while.
				for (came = performance.now(); performance.now() - came < 700 || !last; ) await pause(20);
				const small = await last;
				const half = edgeOf(...withPart(small, ofCutout));
				const [smallPicture, smallExact] = [edgeOf(...withPart(halved(pictures), ofPicture)), edgeOf(...withPart(halved(stills), ofCutout))];
				out.push({ seconds, box: boxOf(picture), exact: apart(exact, picture), half: apart(half, smallPicture), preview: apart(half, smallExact), size: small.width });
			}
			notes.push(...show.notes);
			show.close();
			for (const film of Object.values(films)) film.close();
			return { out, notes };
		})(),
		150,
	);
const withPart = (picture, part) => [picture, part(picture)];

report.ready = true;
