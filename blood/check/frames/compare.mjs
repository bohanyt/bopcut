// Pictures beside each other, and a video file as another program reads it.
import { execFileSync, spawnSync } from "node:child_process";

/** The pictures of a file as another program reads them, as RGBA: those with the numbers `pictures`. */
export function decoded(file, pictures, [width, height]) {
	const told = JSON.parse(execFileSync("ffprobe", ["-v", "error", "-select_streams", "v", "-show_entries", "stream=width,height,color_space,color_range,color_primaries,color_transfer,r_frame_rate,nb_read_packets,codec_name,pix_fmt", "-count_packets", "-of", "json", file], { encoding: "utf8" })).streams[0];
	// A file that says nothing is read as players do: by its size.
	const matrix = { bt709: "bt709", smpte170m: "bt601", bt470bg: "bt601", bt2020nc: "bt2020" }[told.color_space] ?? (told.height >= 720 ? "bt709" : "bt601");
	const pick = pictures.map((n) => `eq(n,${n})`).join("+");
	const how = told.codec_name === "gif" ? "format=rgba" : `scale=in_color_matrix=${matrix}:in_range=${told.color_range === "pc" ? "pc" : "tv"}:flags=bicubic+accurate_rnd+full_chroma_int+full_chroma_inp,format=rgba`;
	const size = told.width !== width || told.height !== height ? `,scale=${width}:${height}` : "";
	const read = spawnSync("ffmpeg", ["-v", "error", "-i", file, "-vf", `select='${pick}',${how}${size}`, "-fps_mode", "passthrough", "-f", "rawvideo", "-"], { maxBuffer: 2 ** 31 });
	const each = width * height * 4;
	const list = [];
	for (let at = 0; at + each <= read.stdout.length; at += each) list.push(read.stdout.subarray(at, at + each));
	return { list, told, count: Number(told.nb_read_packets) };
}

/** A picture as a video can have it at best: one colour for four points, in the matrix of an HD video. */
export function asVideo(data, [width, height]) {
	const [wide, high] = [width + (width % 2), height + (height % 2)];
	const exact = "accurate_rnd+full_chroma_int+full_chroma_inp";
	const go = (input, ...args) => spawnSync("ffmpeg", ["-v", "error", "-f", "rawvideo", ...args, "-f", "rawvideo", "-"], { input, maxBuffer: 2 ** 31 }).stdout;
	const there = go(data, "-pix_fmt", "rgba", "-s", `${width}x${height}`, "-i", "-", "-vf", `scale=${wide}:${high}:out_color_matrix=bt709:out_range=tv:flags=area+${exact},format=yuv420p`);
	return go(there, "-pix_fmt", "yuv420p", "-s", `${wide}x${high}`, "-i", "-", "-vf", `scale=${width}:${height}:in_color_matrix=bt709:in_range=tv:flags=bicubic+${exact},format=rgba`);
}

const BLOCK = 8;
/**
 * How two pictures differ: `shift`, the mean of each colour; `db`, over all; `worst`, the largest difference of the means of
 * squares of 8 by 8 points and where it is; `part`, the share of the squares that are more than `LOOKS` off.
 */
export function compared(a, b, width, height) {
	const LOOKS = 10;
	const sum = [0, 0, 0];
	let squares = 0;
	let most = 0;
	let worst = 0;
	let where = null;
	let off = 0;
	let blocks = 0;
	for (let top = 0; top < height; top += BLOCK)
		for (let left = 0; left < width; left += BLOCK) {
			const [right, bottom] = [Math.min(width, left + BLOCK), Math.min(height, top + BLOCK)];
			let far = 0;
			for (let c = 0; c < 3; c++) {
				let here = 0;
				for (let y = top; y < bottom; y++)
					for (let i = (y * width + left) * 4 + c, end = (y * width + right) * 4; i < end; i += 4) {
						const d = b[i] - a[i];
						here += d;
						squares += d * d;
						if (d > most || -d > most) most = Math.abs(d);
					}
				sum[c] += here;
				far = Math.max(far, Math.abs(here) / ((right - left) * (bottom - top)));
			}
			blocks++;
			if (far > LOOKS) off++;
			if (far > worst) [worst, where] = [far, [left, top]];
		}
	const count = width * height;
	return { shift: sum.map((x) => x / count), db: squares ? 10 * Math.log10(65025 / (squares / (count * 3))) : 99, most, worst, where, part: off / blocks };
}
/** One picture made as small as another: the mean of what each point covers. */
export function smaller(a, width, height, toWidth, toHeight) {
	const out = new Uint8Array(toWidth * toHeight * 4);
	for (let y = 0; y < toHeight; y++)
		for (let x = 0; x < toWidth; x++) {
			const [x0, x1, y0, y1] = [(x * width) / toWidth, ((x + 1) * width) / toWidth, (y * height) / toHeight, ((y + 1) * height) / toHeight];
			const sum = [0, 0, 0, 0];
			let all = 0;
			for (let v = Math.floor(y0); v < y1; v++)
				for (let u = Math.floor(x0); u < x1; u++) {
					const share = (Math.min(u + 1, x1) - Math.max(u, x0)) * (Math.min(v + 1, y1) - Math.max(v, y0));
					const i = (v * width + u) * 4;
					for (let c = 0; c < 4; c++) sum[c] += a[i + c] * share;
					all += share;
				}
			for (let c = 0; c < 4; c++) out[(y * toWidth + x) * 4 + c] = Math.round(sum[c] / all);
		}
	return out;
}
