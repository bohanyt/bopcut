// Server only: opens picture files in a process of their own. The canvas library ends its whole process on some
// damaged files, so one of those ends only this helper: the file is left out, and the next one gets a new helper.
// A helper starts with the first picture and ends with the work it was started for.
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import path from "node:path";
import { type Canvas, createCanvas } from "@napi-rs/canvas";
import { inBackground } from "@/services/jobs/background";
import type { PictureSize } from "./picture-header";

/** How a picture is drawn on a canvas of `width` by `height`: scaled, moved, then turned by `matrix`. */
export type Drawing = PictureSize & { scale: [number, number]; move: [number, number]; matrix: [number, number, number, number, number, number] };

export type Pictures = {
	/** Starts the helper ahead of its first picture. */
	ready: () => void;
	/** The picture as `drawing` says once its size is known; null when it cannot be opened. */
	show: (bytes: Uint8Array, drawing: (size: PictureSize) => Drawing) => Promise<Canvas | null>;
};

type Options = { signal: AbortSignal; /** The canvas library's file. */ canvas?: string | null; /** The longest one picture may take, in ms. */ longest?: number };
type Answer = { width: number; height: number; damaged?: boolean };

const CANVAS = path.join("node_modules", "@napi-rs", "canvas", "index.js");
const LONGEST = 60_000;

/** The library in the nearest node_modules from here up: the helper has no bundle to find it by name. */
function installedCanvas(): string | null {
	for (let dir = process.cwd(); ; dir = path.dirname(dir)) {
		const file = path.join(dir, CANVAS);
		if (existsSync(file)) return file;
		if (path.dirname(dir) === dir) return null;
	}
}

// Both sides send a length (4 bytes), that much JSON, and after some of them bytes: a file, or a picture's pixels.
const program = (canvas: string) => String.raw`
	const { createCanvas, loadImage: plain, Image } = require(${JSON.stringify(canvas)});
	const loadImage = !Image ? plain : (file) => new Promise((resolve, reject) => {
		const im = new Image();
		let stage = "src";
		const cpu = process.cpuUsage();
		const timer = setTimeout(() => { const used = process.cpuUsage(cpu); console.error("PROBE stuck at", stage, "complete", im.complete, im.width + "x" + im.height, "cpu ms", Math.round((used.user + used.system) / 1000)); }, 500);
		const done = (then) => (value) => { clearTimeout(timer); then(value); };
		im.onload = () => { stage = "onload"; im.decode().then(done(() => resolve(im)), done(reject)); };
		im.onerror = done((error) => { stage = "onerror"; reject(error); });
		im.src = file;
	});
	let parts = [], have = 0, wake = () => {};
	process.stdin.on("data", (part) => { parts.push(part); have += part.length; wake(); });
	process.stdin.on("end", () => process.exit());
	process.stdin.on("error", () => process.exit());
	async function take(count) {
		while (have < count) await new Promise((resolve) => { wake = resolve; });
		const all = parts.length === 1 ? parts[0] : Buffer.concat(parts);
		have -= count;
		parts = have ? [all.subarray(count)] : [];
		return all.subarray(0, count);
	}
	function tell(head, body) {
		const text = Buffer.from(JSON.stringify(head)), length = Buffer.alloc(4);
		length.writeUInt32BE(text.length);
		process.stdout.write(Buffer.concat([length, text]));
		if (body) process.stdout.write(body);
	}
	async function work() {
		let image;
		tell({});
		for (;;) {
			const { bytes, draw } = JSON.parse((await take((await take(4)).readUInt32BE())).toString());
			if (draw) {
				const picture = createCanvas(draw.width, draw.height), ctx = picture.getContext("2d");
				ctx.imageSmoothingQuality = "high";
				ctx.scale(...draw.scale);
				ctx.translate(...draw.move);
				ctx.transform(...draw.matrix);
				ctx.drawImage(image, 0, 0, image.width, image.height);
				const { data } = ctx.getImageData(0, 0, draw.width, draw.height);
				tell({}, Buffer.from(data.buffer, data.byteOffset, data.byteLength));
			} else {
				image = undefined;
				const file = await take(bytes);
				image = await loadImage(file).catch(() => undefined);
				tell(image ? { width: image.width, height: image.height } : { damaged: true });
			}
		}
	}
	work().catch(() => process.exit(1));
`;

/** The helper is gone: by itself, or stopped. */
class Ended extends Error {}

function startHelper({ signal, canvas = installedCanvas() }: Options) {
	if (!canvas) throw new Error("Pictures cannot be opened: the canvas library is not installed.");
	const child = inBackground(spawn(process.execPath, ["-e", program(canvas)], {
		windowsHide: true, stdio: ["pipe", "pipe", "inherit"],
		// A helper that ends on a damaged file is no news for the makers of the runtime.
		env: { ...process.env, BUN_ENABLE_CRASH_REPORTING: "0" },
	}));
	let parts: Buffer[] = [], have = 0, ended = false, wake = () => {};
	const stop = () => { child.kill("SIGKILL"); };
	const end = () => {
		ended = true;
		signal.removeEventListener("abort", stop);
		wake();
	};
	child.stdout.on("data", (part: Buffer) => { parts.push(part); have += part.length; wake(); });
	child.stdin.on("error", () => {}); // It may end while a file is being sent.
	child.on("error", end);
	child.on("close", end);
	const born = performance.now(), probe = ((globalThis as any).__probe ??= { started: 0, hello: [] as number[], ended: [] as string[] });
	probe.started++;
	child.stdout.once("data", () => probe.hello.push(Math.round(performance.now() - born)));
	child.on("exit", (code, signalled) => probe.ended.push(`${code}/${signalled}`));
	signal.addEventListener("abort", stop, { once: true });
	const take = async (count: number): Promise<Buffer> => {
		while (have < count) {
			if (ended) throw new Ended();
			await new Promise<void>((resolve) => { wake = resolve; });
		}
		const all = parts.length === 1 ? parts[0] : Buffer.concat(parts);
		have -= count;
		parts = have ? [all.subarray(count)] : [];
		return all.subarray(0, count);
	};
	return {
		used: false, stop, take,
		tell(head: { bytes: number } | { draw: Drawing }, body?: Uint8Array) {
			const text = Buffer.from(JSON.stringify(head)), length = Buffer.alloc(4);
			length.writeUInt32BE(text.length);
			child.stdin.write(Buffer.concat([length, text]));
			if (body) child.stdin.write(body);
		},
		async answer(): Promise<Answer> {
			const length = (await take(4)).readUInt32BE();
			// Not one of its answers: the file broke more than itself.
			if (length > 1000) throw new Ended();
			try {
				return JSON.parse((await take(length)).toString()) as Answer;
			} catch {
				throw new Ended();
			}
		},
		/** `work`, with the helper stopped when it takes longer than `limit` ms. */
		async within<T>(limit: number, work: () => Promise<T>): Promise<T> {
			const timer = setTimeout(stop, limit);
			try {
				return await work();
			} finally {
				clearTimeout(timer);
			}
		},
	};
}

function canvasOf(pixels: Buffer, { width, height }: PictureSize): Canvas {
	const picture = createCanvas(width, height), ctx = picture.getContext("2d"), image = ctx.createImageData(width, height);
	image.data.set(pixels);
	ctx.putImageData(image, 0, 0);
	return picture;
}

/** `work` with what opens pictures for it. */
export async function withPictures<T>(options: Options, work: (pictures: Pictures) => Promise<T>): Promise<T> {
	const { signal, longest = LONGEST } = options;
	let helper: ReturnType<typeof startHelper> | undefined;
	const ready = () => (helper ??= startHelper(options));
	const show: Pictures["show"] = async (bytes, drawing) => {
		for (;;) {
			signal.throwIfAborted();
			const current = ready(), fresh = !current.used;
			current.used = true;
			if (fresh) {
				await current.within(LONGEST, current.answer).catch(() => {
					current.stop();
					helper = undefined;
					signal.throwIfAborted();
					throw new Error("Pictures cannot be opened: the program that opens them did not start.");
				});
			}
			try {
				return await current.within(longest, async () => {
					current.tell({ bytes: bytes.byteLength }, bytes);
					const { width, height, damaged } = await current.answer();
					if (damaged) return null;
					const draw = drawing({ width, height });
					current.tell({ draw });
					await current.answer();
					return canvasOf(await current.take(draw.width * draw.height * 4), draw);
				});
			} catch (error) {
				if (!(error instanceof Ended)) throw error;
				current.stop();
				helper = undefined;
				signal.throwIfAborted();
				// One that opened other files before may have been broken by those: this file gets a helper of its own first.
				if (fresh) return null;
			}
		}
	};
	try {
		return await work({ ready: () => { ready(); }, show });
	} finally {
		helper?.stop();
	}
}
