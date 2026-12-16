import { createHash, randomUUID } from "node:crypto";
import { promises as fs } from "node:fs";
import { availableParallelism, tmpdir } from "node:os";
import path from "node:path";
import { clipSpeed } from "@/retime/curve";
import type { RetimeConfig } from "@/timeline/types";
import { runBackgroundProcess, withToolScratch } from "@/retrieval/process";
import { toolsFromEnv } from "@/retrieval/server";
import { proxyFingerprintRegions } from "@/services/proxies/identity";
import type { TScene } from "@/timeline";
import { TICKS_PER_SECOND } from "@/wasm";
import { outputClip, timelineItems, transformGlides } from "./draft-check";
import { activePictureFrame, edgeCuts, innerCuts, pictureBytes, pictureEvents, pictureFeature, pictureHeight, pictureMatch, pictureWidth,
	sampleFractions, type EdgeCut, type PictureEvent, type PictureFrame } from "./draft-picture-metrics";
import { fileInside } from "./inside";
import { screenChecks, type ScreenFinding, type ScreenRead } from "./draft-check-screens";
import { findTextLines, flatShare, screenFlatShare, screenReadSize } from "./screen-text";

export const pictureDefaults = { limit: 120, distance: 0.038, freezeSeconds: 0.35, outlierDistance: 0.2, cutDistance: 0.1,
	textHeight: 0.025, blankSeconds: 1 };
export type PictureOptions = typeof pictureDefaults;
type AddressedClip = ReturnType<typeof outputClip> & { mediaId: string };
/** `entry` and `exit` say whether the shot's first and last instants are the clip's own edges, not the range's. */
type Shot = { clip: AddressedClip; lane: string; from: number; to: number; still: boolean; entry: boolean; exit: boolean;
	/** Its speed (for what was read of it), the slowest it gets, and where a moment of the source (seconds) shows, in root seconds. */
	retime?: RetimeConfig; minRate: number; shownAt: (source: number) => number;
	/** The source's picture size, when known: its sampled frames are then read for text too. */
	size?: { width: number; height: number };
	/** Where the clip's pan or zoom moves within the shot, in root and source seconds. */
	glides?: Glide[] };
type Glide = { root: [number, number]; source: [number, number]; properties: string[] };
type GlideCut = { glide: number; at: number; distance: number; before: Uint8Array; after: Uint8Array };
type Scan = { samples: Uint8Array[]; events: PictureEvent[]; cuts: EdgeCut[]; omittedEvents: number; incomplete: boolean; screens: ScreenRead[];
	glideCuts: GlideCut[] };
type SampledShot = { shot: Shot; scan: Scan; features: ReturnType<typeof pictureFeature>[] };
export type PictureFinding = Omit<ScreenFinding, "kind"> & {
	kind: "look-alike-shots" | "look-alike-run" | "missing-picture-media" | "entry-cut" | "exit-cut" | "move-across-cut" | PictureEvent["kind"] |
		ScreenFinding["kind"];
	/** The transform properties that move across the cut. */
	properties?: string[];
	from: number; to: number; clips: AddressedClip[]; picture?: string; omittedClips?: number; rms?: number; matchingSamples?: number;
	frames?: number; seconds?: number; uses?: number; sourceCut?: number;
};
type Finding = { finding: PictureFinding; images: Uint8Array[] };
type Source = { file: string; key: string; size: number; mtimeMs: number };
/**
 * Shots decoded at once: each FFmpeg runs on one thread, so a few run side by side on half the cores
 * (at most four, so a laptop stays usable and memory stays small).
 */
export const PICTURE_WORKERS = Math.max(1, Math.min(4, Math.floor(availableParallelism() / 2)));
export type PictureReport = {
	findings: PictureFinding[]; settings: PictureOptions; shots: number; sampled: number; skipped: number;
	limited: number; incompleteWindows: number; omittedEvents: number; evidenceOmitted: number; timedOut: boolean;
	missingFfmpeg: boolean;
};
export type PictureMedia = { id: string; diskFile?: string; fileType?: string; width?: number; height?: number };
type Media = PictureMedia;

const maxFrames = 480;
const maxEvidence = 12;
const maxEventsPerShot = 4;
/** Source seconds read at each end of a long shot for scene cuts next to its edges. */
const edgeWindow = 0.5;
const allowedFormats = "mov,matroska,webm,avi,mpegts,mpeg,m4v,ogg,image2,png_pipe,jpeg_pipe,webp_pipe";
const rounded = (value: number) => Number(value.toFixed(6));
const isMissing = (error: unknown) => (error as NodeJS.ErrnoException)?.code === "ENOENT";
export class MissingFfmpeg extends Error {}

export async function mediaFile(directory: string, asset: Media) {
	const name = asset.diskFile;
	if (name && /^[\w-]+\.[a-z0-9]{1,10}$/i.test(name) && path.parse(name).name === asset.id &&
		/^(video|image)\//.test(asset.fileType ?? "")) return fileInside(directory, "media", name);
}

async function mediaFingerprint(file: string, signal: AbortSignal) {
	const input = await fs.open(file, "r");
	try {
		const { size, mtimeMs } = await input.stat();
		const hash = createHash("sha256").update(String(size));
		for (const { start, end } of proxyFingerprintRegions(size)) {
			signal.throwIfAborted();
			const bytes = Buffer.alloc(end - start);
			if ((await input.read(bytes, 0, bytes.length, start)).bytesRead !== bytes.length) throw new Error("Media changed during fingerprinting");
			hash.update(bytes);
		}
		const current = await input.stat();
		if (current.size !== size || current.mtimeMs !== mtimeMs) throw new Error("Media changed during fingerprinting");
		return { key: hash.digest("hex"), size, mtimeMs };
	} finally { await input.close(); }
}

export async function decodeWindow(file: string, start: number, length: number, temp: string, root: string,
	signal: AbortSignal, still: boolean) {
	const [exe, ...defaults] = toolsFromEnv().ffmpeg;
	// Its own file: several windows decode at once.
	const raw = path.join(temp, `sample-${randomUUID()}.rgb`);
	const args = [...defaults, "-hide_banner", "-nostdin", "-v", "error", "-y", "-threads", "1",
		"-protocol_whitelist", "file", "-format_whitelist", allowedFormats,
		...(still ? [] : ["-ss", String(start), "-t", String(length)]), "-i", file,
		"-filter_complex_threads", "1", "-filter_complex",
		`[0:v:0]scale=${pictureWidth}:${pictureHeight}:flags=area,format=rgb24,settb=AVTB,split[pixels][timestamps]`];
	for (const [label, format, output] of [["pixels", "rawvideo", raw], ["timestamps", "framecrc", "-"]]) {
		args.push("-map", `[${label}]`, "-fps_mode", "passthrough", "-enc_time_base", "1:1000000",
			"-c:v", "rawvideo", "-threads", "1", "-frames:v", String(still ? 1 : maxFrames), "-f", format, output);
	}
	let stdout: string;
	try {
		({ stdout } = await runBackgroundProcess(exe, args, AbortSignal.any([signal, AbortSignal.timeout(5_000)]), root));
	} catch (error) {
		if (isMissing(error) && (error as Error).message === "tool exited with code 127") throw new MissingFfmpeg();
		throw error;
	}
	const rows = stdout.split(/\r?\n/);
	const timeBase = rows.find(row => row.startsWith("#tb 0:"))?.match(/(\d+)\/(\d+)/);
	const unit = timeBase ? Number(timeBase[1]) / Number(timeBase[2]) : 0;
	const bytes = await fs.readFile(raw);
	await fs.rm(raw, { force: true });
	const stamps = rows.filter(row => /^0,/.test(row)).map(row => row.split(","));
	if (!unit || bytes.length !== stamps.length * pictureBytes) return { frames: [], capped: false };
	const frames = stamps.map(([, , pts], index): PictureFrame => ({
		at: start + Number(pts) * unit,
		rgb: bytes.subarray(index * pictureBytes, (index + 1) * pictureBytes),
	})).filter(({ at }) => Number.isFinite(at));
	if (frames.some((frame, i) => i > 0 && frame.at <= frames[i - 1].at)) return { frames: [], capped: false };
	return { frames, capped: stamps.length === maxFrames };
}

/**
 * Gray frames of a file at source `times`, its long side `screenReadSize` pixels: how flat each is, its mean
 * level, and its text lines when it looks like a screen. Empty when the frames cannot be read.
 */
async function readScreens(file: string, times: number[], size: { width: number; height: number }, still: boolean, temp: string,
	root: string, signal: AbortSignal): Promise<ScreenRead[]> {
	const scale = screenReadSize / Math.max(size.width, size.height);
	const width = Math.max(2, Math.round(size.width * scale / 2) * 2), height = Math.max(2, Math.round(size.height * scale / 2) * 2);
	const [exe, ...defaults] = toolsFromEnv().ffmpeg;
	const inputs = still ? [0] : times;
	const outputs = inputs.map(() => path.join(temp, `screen-${randomUUID()}.gray`));
	const args = [...defaults, "-hide_banner", "-nostdin", "-v", "error", "-y", "-threads", "1",
		"-protocol_whitelist", "file", "-format_whitelist", allowedFormats];
	for (const at of inputs) args.push(...(still ? [] : ["-ss", String(Math.max(0, at))]), "-i", file);
	args.push("-filter_complex_threads", "1", "-filter_complex",
		inputs.map((_, i) => `[${i}:v:0]scale=${width}:${height}:flags=area,format=gray[s${i}]`).join(";"));
	outputs.forEach((output, i) => args.push("-map", `[s${i}]`, "-frames:v", "1", "-c:v", "rawvideo", "-f", "rawvideo", output));
	try {
		await runBackgroundProcess(exe, args, AbortSignal.any([signal, AbortSignal.timeout(20_000)]), root);
		const reads: ScreenRead[] = [];
		for (const output of outputs) {
			const bytes = await fs.readFile(output);
			if (bytes.length !== width * height) return [];
			const frame = { pixels: new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.length), width, height };
			const flat = flatShare(frame);
			reads.push({ flat, level: bytes.reduce((sum, value) => sum + value, 0) / bytes.length,
				lines: flat >= screenFlatShare ? findTextLines(frame) : [] });
		}
		return still ? times.map(() => reads[0]) : reads;
	} catch (error) {
		if (isMissing(error) && (error as Error).message === "tool exited with code 127") throw new MissingFfmpeg();
		signal.throwIfAborted();
		// A frame that cannot be read (a seek past the end, a broken file) leaves only the text checks out.
		return [];
	} finally {
		await Promise.all(outputs.map((output) => fs.rm(output, { force: true })));
	}
}

async function scanShot(shot: Shot, file: string, temp: string, directory: string, options: PictureOptions, signal: AbortSignal): Promise<Scan> {
	const duration = shot.to - shot.from;
	const anchors = sampleFractions.map(fraction => shot.from + duration * fraction);
	const windows = shot.still ? [{ from: 0, to: 0.1, anchors: [0, 0, 0] }] :
		duration <= 6 ? [{ from: shot.from, to: shot.to, anchors }] : [
			...shot.entry ? [{ from: shot.from, to: shot.from + edgeWindow, anchors: [] }] : [],
			...anchors.map(at => ({ from: Math.max(shot.from, at - 0.6), to: Math.min(shot.to, at + 0.6), anchors: [at] })),
			...shot.exit ? [{ from: shot.to - edgeWindow, to: shot.to, anchors: [] }] : [],
		];
	const samples: Uint8Array[] = [];
	const events: PictureEvent[] = [];
	const cuts: EdgeCut[] = [];
	let omittedEvents = 0, incomplete = false;
	for (const window of windows) {
		signal.throwIfAborted();
		const read = (preroll: number) => {
			const start = Math.max(0, window.from - preroll);
			return decodeWindow(file, start, window.to - start, temp, directory, signal, shot.still);
		};
		let { frames, capped } = await read(0.25);
		if (!shot.still && window.from > 0.25 && (!frames.length || frames[0].at > window.from + 0.000001)) {
			({ frames, capped } = await read(2));
		}
		if (capped) incomplete = true;
		for (const at of window.anchors) {
			const frame = shot.still ? frames[0] : activePictureFrame(frames, at, window.to, capped);
			if (frame) samples.push(frame.rgb.slice());
		}
		if (shot.still) continue;
		const inside = frames.filter(frame => frame.at >= window.from && frame.at < window.to);
		const carried = activePictureFrame(frames, window.from, window.to, capped);
		if (carried && carried.at < window.from) inside.unshift({ ...carried, at: window.from });
		const edges = { entry: shot.entry && window.from === shot.from, exit: shot.exit && window.to === shot.to && !capped };
		if (edges.entry || edges.exit) {
			for (const cut of edgeCuts(inside, edges, options.cutDistance)) {
				cuts.push({ ...cut, before: { ...cut.before, rgb: cut.before.rgb.slice() }, after: { ...cut.after, rgb: cut.after.rgb.slice() } });
			}
		}
		// The edge windows of a long shot are read for cuts only; the sampled windows can overlap them.
		if (!window.anchors.length) continue;
		const found = pictureEvents(inside, options.freezeSeconds * shot.minRate, options.outlierDistance);
		for (const event of found) {
			if (events.length >= maxEventsPerShot) { omittedEvents++; continue; }
			events.push({ ...event, frame: { ...event.frame, rgb: event.frame.rgb.slice() } });
		}
	}
	const screens = shot.size ? await readScreens(file, anchors, shot.size, shot.still, temp, directory, signal) : [];
	// A pan or zoom that glides across a cut in the source: the move carries on into a different picture.
	const glideCuts: GlideCut[] = [];
	for (const [index, glide] of (shot.still ? [] : shot.glides ?? []).entries()) {
		signal.throwIfAborted();
		const [from, to] = glide.source;
		const start = Math.max(0, from - 0.25);
		const { frames, capped } = await decodeWindow(file, start, to - start, temp, directory, signal, false);
		if (capped) incomplete = true;
		const inside = frames.filter((frame) => frame.at >= from && frame.at < to);
		for (const cut of innerCuts(inside, options.cutDistance)) {
			glideCuts.push({ glide: index, at: cut.at, distance: cut.distance, before: cut.before.rgb.slice(), after: cut.after.rgb.slice() });
		}
	}
	return { samples, events, cuts, omittedEvents, screens, glideCuts,
		incomplete: incomplete || samples.length !== sampleFractions.length || windows.length > 1 };
}

async function groupsAndRuns(sampled: SampledShot[], shots: Shot[], threshold: number, signal: AbortSignal): Promise<Finding[]> {
	const groups: SampledShot[][] = [];
	const membership = new Map<Shot, number>();
	const results: Finding[] = [];
	const score = (a: SampledShot, b: SampledShot) => pictureMatch(a.features, b.features, threshold);
	const sampleClips = (clips: AddressedClip[], other: AddressedClip) =>
		clips.slice(0, 5).includes(other) ? clips.slice(0, 5) : [...clips.slice(0, 4), other];
	for (const [index, shot] of sampled.entries()) {
		if (index % 16 === 0) {
			await new Promise<void>((resolve) => setImmediate(resolve));
			signal.throwIfAborted();
		}
		const group = groups.find(list => list.every(item => score(shot, item)));
		if (group) group.push(shot);
		else groups.push([shot]);
	}
	for (const [index, group] of groups.entries()) {
		const a = group[0];
		const b = group.find(item => item.shot.clip.mediaId !== a.shot.clip.mediaId);
		if (!b) continue;
		const match = score(a, b)!;
		for (const member of group) membership.set(member.shot, index);
		const clips = group.map(({ shot }) => shot.clip);
		results.push({ finding: { kind: "look-alike-shots", from: clips[0].from, to: Math.max(...clips.map(clip => clip.to)),
			clips: sampleClips(clips, b.shot.clip), omittedClips: Math.max(0, clips.length - 5), uses: clips.length,
			rms: rounded(match.rms), matchingSamples: match.matches },
			images: [a.scan.samples[match.evidenceIndex], b.scan.samples[match.evidenceIndex]] });
	}
	const lanes = new Map<string, Shot[]>();
	for (const shot of shots) {
		const lane = lanes.get(shot.lane);
		if (lane) lane.push(shot);
		else lanes.set(shot.lane, [shot]);
	}
	for (const lane of lanes.values()) {
		for (let first = 0, next = 1; first < lane.length; first = next, next++) {
			const group = membership.get(lane[first]);
			if (group === undefined) continue;
			while (next < lane.length && membership.get(lane[next]) === group && lane[next - 1].clip.to === lane[next].clip.from) next++;
			const run = lane.slice(first, next);
			const second = run.find(shot => shot.clip.mediaId !== run[0].clip.mediaId);
			if (!second) continue;
			const a = groups[group].find(value => value.shot === run[0])!;
			const b = groups[group].find(value => value.shot === second)!;
			const match = score(a, b)!;
			results.push({ finding: { kind: "look-alike-run", from: a.shot.clip.from, to: run.at(-1)!.clip.to,
				clips: sampleClips(run.map(({ clip }) => clip), b.shot.clip), omittedClips: Math.max(0, run.length - 5),
				uses: run.length, rms: rounded(match.rms), matchingSamples: match.matches },
				images: [a.scan.samples[match.evidenceIndex], b.scan.samples[match.evidenceIndex]] });
		}
	}
	return results;
}

async function writeEvidence(rows: Finding[], directory: string, signal: AbortSignal) {
	if (!rows.length) return 0;
	const temp = await fs.realpath(tmpdir());
	const projects = await fs.realpath(path.dirname(directory));
	const relative = path.relative(projects, temp);
	if (!relative || (relative !== ".." && !relative.startsWith(".." + path.sep) && !path.isAbsolute(relative))) return rows.length;
	const { createCanvas } = await import("@napi-rs/canvas");
	const evidence = await fs.mkdtemp(path.join(temp, "bopencut-draft-pictures-"));
	for (const [index, row] of rows.slice(0, maxEvidence).entries()) {
		signal.throwIfAborted();
		const canvas = createCanvas(pictureWidth * row.images.length, pictureHeight);
		const context = canvas.getContext("2d");
		for (const [slot, rgb] of row.images.entries()) {
			const image = context.createImageData(pictureWidth, pictureHeight);
			for (let p = 0, j = 0; p < rgb.length; p += 3, j += 4) {
				image.data[j] = rgb[p];
				image.data[j + 1] = rgb[p + 1];
				image.data[j + 2] = rgb[p + 2];
				image.data[j + 3] = 255;
			}
			context.putImageData(image, pictureWidth * slot, 0);
		}
		const file = path.join(evidence, `finding-${index + 1}.png`);
		await fs.writeFile(file, canvas.toBuffer("image/png"), { mode: 0o600, flag: "wx" });
		row.finding.picture = file;
	}
	return Math.max(0, rows.length - maxEvidence);
}

export async function inspectDraftPictures({ root, scenes, media, directory, from, to, options, signal, budgetMs, canvas }: {
	root: TScene; scenes: TScene[]; media: Media[]; directory: string; from: number; to: number;
	options: PictureOptions; signal: AbortSignal; budgetMs: number;
	/** The project's canvas: with it, the sampled frames are also checked for readable screen text. */
	canvas?: { width: number; height: number };
}): Promise<PictureReport> {
	const start = Math.round(from * TICKS_PER_SECOND), end = Math.round(to * TICKS_PER_SECOND);
	const shots: Shot[] = [];
	const sizes = new Map(media.flatMap((asset) => asset.width && asset.height ? [[asset.id, { width: asset.width, height: asset.height }] as const] : []));
	const visited = { truncated: false };
	for (const { element, clip, origin, lane } of timelineItems(root, scenes, signal, visited)) {
		if ((element.type !== "video" && element.type !== "image") || clip.from >= end || clip.to <= start) continue;
		const first = Math.max(start, clip.from), last = Math.min(end, clip.to);
		const speed = clipSpeed(element);
		const source = (root: number) => (element.trimStart + speed.sourceAt(root - origin)) / TICKS_PER_SECOND;
		const glides = element.type === "video" ? transformGlides(element).flatMap(({ from: a, to: b, properties }): Glide[] => {
			const rootFrom = Math.max(first, origin + a), rootTo = Math.min(last, origin + b);
			return rootTo > rootFrom ? [{ root: [rootFrom / TICKS_PER_SECOND, rootTo / TICKS_PER_SECOND], source: [source(rootFrom), source(rootTo)], properties }] : [];
		}) : [];
		shots.push({ clip: { ...outputClip({ ...clip, from: first, to: last }), mediaId: element.mediaId }, lane,
			...(element.type === "video" && element.retime && { retime: element.retime }), minRate: speed.minRate,
			shownAt: (at) => (origin + speed.clipAt(at * TICKS_PER_SECOND - element.trimStart)) / TICKS_PER_SECOND,
			from: source(first), to: source(last), still: element.type === "image",
			entry: first === clip.from, exit: last === clip.to, ...(canvas && sizes.has(element.mediaId) && { size: sizes.get(element.mediaId) }),
			...(glides.length && { glides }) });
	}
	shots.sort((a, b) => a.clip.from - b.clip.from || a.clip.to - b.clip.to);
	const report: PictureReport = { findings: [], settings: options, shots: shots.length, sampled: 0, skipped: 0,
		limited: Math.max(0, shots.length - options.limit), incompleteWindows: 0, omittedEvents: 0,
		evidenceOmitted: 0, timedOut: false, missingFfmpeg: false };
	if (!shots.length) return report;
	const timeout = AbortSignal.timeout(budgetMs);
	const scanSignal = AbortSignal.any([signal, timeout]);
	const assets = new Map(media.map(asset => [asset.id, asset]));
	const findings: Finding[] = [];
	const sampled: SampledShot[] = [];
	const missing = (shot: Shot) => findings.push({ finding: { kind: "missing-picture-media", from: shot.clip.from,
		to: shot.clip.to, clips: [shot.clip] }, images: [] });
	// One fingerprint per source and one decode per source range, shared by the shots that need them.
	const sources = new Map<string, Promise<Source | undefined>>();
	const inputs = new Map<string, string>();
	/** Finished reads by content and range: identical files share them. */
	const done = new Map<string, Scan>();
	/** Reads in flight, by file and range: a read of another file's copy is never waited on. */
	const reading = new Map<string, Promise<Scan>>();
	const sourceOf = (id: string) => {
		let found = sources.get(id);
		if (!found) {
			const pending: Promise<Source | undefined> = (async () => {
				const asset = assets.get(id);
				const input = (asset && await mediaFile(directory, asset)) ?? undefined;
				if (!input) return undefined;
				inputs.set(id, input);
				return { file: input, ...await mediaFingerprint(input, scanSignal) };
			})();
			found = pending;
			sources.set(id, pending);
			pending.catch(() => { if (sources.get(id) === pending) sources.delete(id); });
		}
		return found;
	};
	type Result = Scan | "missing" | undefined;
	const limit = Math.min(shots.length, options.limit);
	const results: Result[] = new Array(limit);
	await withToolScratch(signal, path.dirname(directory), async (temp) => {
		const inspect = async (shot: Shot, retried = false): Promise<Result> => {
			const id = shot.clip.mediaId;
			const fingerprint = sourceOf(id);
			const source = await fingerprint;
			if (!source) return "missing";
			const key = JSON.stringify([source.key, shot.still, shot.still ? 0 : shot.from, shot.still ? 0 : shot.to, shot.retime ?? null,
				!shot.still && shot.entry, !shot.still && shot.exit, shot.glides?.map((glide) => glide.source) ?? []]);
			const cached = done.get(key);
			if (cached) return cached;
			const readKey = JSON.stringify([source.file, key]);
			let scanning = reading.get(readKey);
			if (!scanning) {
				const pending = scanShot(shot, source.file, temp, path.dirname(directory), options, scanSignal);
				scanning = pending;
				reading.set(readKey, pending);
				const forget = () => { if (reading.get(readKey) === pending) reading.delete(readKey); };
				pending.then(forget, forget);
			}
			const scan = await scanning;
			const after = await fs.stat(source.file);
			if (after.size !== source.size || after.mtimeMs !== source.mtimeMs) {
				// The file changed while it was read: forget that fingerprint, and read the new file once.
				if (sources.get(id) === fingerprint) sources.delete(id);
				return retried ? undefined : inspect(shot, true);
			}
			done.set(key, scan);
			return scan;
		};
		let next = 0;
		let stopped = false;
		const worker = async () => {
			while (!stopped && !scanSignal.aborted) {
				const index = next++;
				if (index >= limit) return;
				const shot = shots[index];
				try {
					results[index] = await inspect(shot);
				} catch (error) {
					if (scanSignal.aborted) return;
					if (error instanceof MissingFfmpeg) {
						report.missingFfmpeg = true;
						stopped = true;
						return;
					}
					const input = inputs.get(shot.clip.mediaId);
					if (input && await fs.stat(input).then(() => false, isMissing)) {
						sources.set(shot.clip.mediaId, Promise.resolve(undefined));
						results[index] = "missing";
					}
				}
			}
		};
		await Promise.all(Array.from({ length: Math.min(PICTURE_WORKERS, limit) }, worker));
	});
	const screens = canvas && screenChecks({ root, scenes, from, to, canvas, media, options });
	// In shot order, as when the shots were read one after another.
	for (const [index, result] of results.entries()) {
		const shot = shots[index];
		if (result === "missing") { missing(shot); continue; }
		if (!result) continue;
		if (screens && result.screens.length) {
			const { from: shotFrom, to: shotTo } = shot.clip;
			const times = sampleFractions.map((fraction) => shotFrom + (shotTo - shotFrom) * fraction);
			for (const row of screens({ address: shot.clip.address, from: shotFrom, to: shotTo, times, reads: result.screens, video: !shot.still })) {
				findings.push({ finding: { ...row, from: shotFrom, to: shotTo, clips: [shot.clip] }, images: [] });
			}
		}
		if (result.incomplete) report.incompleteWindows++;
		report.omittedEvents += result.omittedEvents;
		if (result.samples.length === sampleFractions.length) {
			sampled.push({ shot, scan: result, features: result.samples.map(pictureFeature) });
		}
		for (const cut of result.cuts) {
			const at = rounded(shot.shownAt(cut.cut));
			const [from, to] = cut.edge === "entry" ? [shot.clip.from, at] : [at, shot.clip.to];
			findings.push({ finding: { kind: cut.edge === "entry" ? "entry-cut" : "exit-cut", from, to, clips: [shot.clip],
				frames: cut.frames, seconds: rounded(to - from), rms: rounded(cut.distance), sourceCut: rounded(cut.cut) },
			images: [cut.before.rgb, cut.after.rgb] });
		}
		for (const cut of result.glideCuts) {
			const glide = shot.glides![cut.glide];
			findings.push({ finding: { kind: "move-across-cut", from: rounded(glide.root[0]), to: rounded(glide.root[1]), clips: [shot.clip],
				at: rounded(shot.shownAt(cut.at)), sourceCut: rounded(cut.at), rms: rounded(cut.distance),
				properties: glide.properties }, images: [cut.before, cut.after] });
		}
		for (const event of result.events) {
			const from = rounded(shot.shownAt(event.from));
			const to = rounded(shot.shownAt(event.to));
			findings.push({ finding: { kind: event.kind, from, to, clips: [shot.clip], frames: event.frames,
				rms: rounded(event.distance), seconds: rounded(to - from) }, images: [event.frame.rgb] });
		}
	}
	signal.throwIfAborted();
	report.timedOut = timeout.aborted;
	report.sampled = sampled.length;
	report.skipped = Math.min(shots.length, options.limit) - report.sampled;
	findings.push(...await groupsAndRuns(sampled, shots, options.distance, signal));
	findings.sort((a, b) => a.finding.from - b.finding.from || a.finding.to - b.finding.to);
	report.evidenceOmitted = await writeEvidence(findings.filter(row => row.images.length), directory, signal);
	report.findings = findings.map(({ finding }) => finding);
	return report;
}
