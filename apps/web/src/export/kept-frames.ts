// What an export encoded so far, kept in the browser's private storage, so an export that stops (cancelled,
// the tab closed, the browser or the computer gone down) continues there the next time instead of at frame 0.
//
// Only the encoded video is kept, about five seconds to a file: each file starts with a key frame, and a file
// counts only once it is closed, so a crash never leaves half of one. The next export of the same thing (its
// key, see kept-key.ts) puts those packets into its new file as they are and starts drawing after them. The
// sound is cheap and is mixed again. Nothing is read back or joined in an export that does not stop.
//
// Keeping must never harm the export itself: anything that goes wrong here only means nothing is kept.
import { EncodedPacket } from "mediabunny";
import { waitAtMost } from "@/utils/abort";
import type { ExportStorage } from "./output-file";

const FOLDER = "export-parts";
const LOCK_PREFIX = "bopcut-export-parts:";
/** A part closes at the first key frame after this much video; the encoder makes one every 5 s. */
const PART_SECONDS = 4;
/** Stopped exports besides this one that stay, newest first, and for how long. */
const OTHERS_KEPT = 2;
const OTHERS_MS = 3 * 24 * 60 * 60_000;
/** Video waiting for a slow disk: past this nothing more is kept, instead of filling the memory. */
const MAX_WAITING_BYTES = 64 * 1024 * 1024;
/** How long an export that ended waits for what is still being written: a disk that hangs must not hold it. */
const DRAIN_MS = 5000;
const VERSION = 1;

export type KeptLocks = {
	request(name: string, options: { ifAvailable: true }, callback: (lock: unknown) => Promise<void> | void): Promise<unknown>;
	query(): Promise<{ held?: { name?: string }[] }>;
};

type Config = { codec: string; codedWidth?: number; codedHeight?: number; colorSpace?: VideoColorSpaceInit; description?: number[] };
type PartHeader = { v: number; config: Config; packets: [timestamp: number, duration: number, key: 0 | 1, bytes: number][] };
type Part = { name: string; header: PartHeader; dataAt: number; frames: number };
type Folder = Awaited<ReturnType<Awaited<ReturnType<ExportStorage["getDirectory"]>>["getDirectoryHandle"]>>;

const storedConfig = (config: VideoDecoderConfig): Config => {
	const { description } = config;
	const bytes = description && (ArrayBuffer.isView(description)
		? new Uint8Array(description.buffer, description.byteOffset, description.byteLength)
		: new Uint8Array(description));
	return {
		codec: config.codec, codedWidth: config.codedWidth, codedHeight: config.codedHeight,
		...(config.colorSpace && { colorSpace: {
			primaries: config.colorSpace.primaries, transfer: config.colorSpace.transfer,
			matrix: config.colorSpace.matrix, fullRange: config.colorSpace.fullRange,
		} }),
		...(bytes && { description: [...bytes] }),
	};
};

/** Whether one track can hold what two encoders made: the same codec string, codec header and color range. */
export function sameDecoder(a: VideoDecoderConfig, b: VideoDecoderConfig): boolean {
	const [one, two] = [storedConfig(a), storedConfig(b)];
	return one.codec === two.codec && one.codedWidth === two.codedWidth && one.codedHeight === two.codedHeight &&
		!!one.colorSpace?.fullRange === !!two.colorSpace?.fullRange &&
		JSON.stringify(one.description) === JSON.stringify(two.description);
}

/** Reads a part's header; null when the file is not a whole part. */
async function readPart({ folder, name }: { folder: Folder; name: string }): Promise<Omit<Part, "frames"> | null> {
	try {
		const file = await (await folder.getFileHandle(name)).getFile();
		const length = new DataView(await file.slice(0, 4).arrayBuffer()).getUint32(0);
		const header = JSON.parse(await file.slice(4, 4 + length).text()) as PartHeader;
		if (header.v !== VERSION || !header.packets.length || header.packets[0][2] !== 1) return null;
		const bytes = header.packets.reduce((sum, packet) => sum + packet[3], 0);
		return file.size === 4 + length + bytes ? { name, header, dataAt: 4 + length } : null;
	} catch {
		return null;
	}
}

/** Whether the packets are exactly the frames from `first` on, with none left out or twice. */
function isRun({ packets, first, fps }: { packets: PartHeader["packets"]; first: number; fps: number }): boolean {
	const frames = packets.map(([timestamp]) => Math.round(timestamp * fps)).sort((a, b) => a - b);
	return frames.every((frame, index) => frame === first + index);
}

/** Removes what other stopped exports left, but for the newest two of the last three days. */
async function tidy({ folder, names, key, locks, now }: { folder: Folder; names: string[]; key: string; locks: KeptLocks; now: number }) {
	const held = new Set(((await locks.query()).held ?? []).map((lock) => lock.name));
	const others = Map.groupBy(names.filter((name) => !name.startsWith(`${key}.`)), (name) => name.split(".")[0]);
	const stopped: { names: string[]; at: number }[] = [];
	for (const [other, files] of others) {
		if (held.has(LOCK_PREFIX + other)) continue;
		const times = await Promise.all(files.map(async (name) => (await (await folder.getFileHandle(name)).getFile()).lastModified).map((time) => time.catch(() => 0)));
		stopped.push({ names: files, at: Math.max(...times) });
	}
	stopped.sort((a, b) => b.at - a.at);
	for (const { names: files } of stopped.filter(({ at }, index) => index >= OTHERS_KEPT || now - at > OTHERS_MS)) {
		for (const name of files) await folder.removeEntry(name).catch(() => {});
	}
}

const browserStorage = () => globalThis.navigator?.storage as unknown as ExportStorage | undefined;
const browserLocks = () => globalThis.navigator?.locks as unknown as KeptLocks | undefined;

/** How much room stopped exports take here. Nothing is made, and what cannot be read counts as nothing. */
export async function keptBytes({ storage = browserStorage() }: { storage?: ExportStorage } = {}): Promise<number> {
	let bytes = 0;
	try {
		const folder = await (await storage?.getDirectory?.())?.getDirectoryHandle(FOLDER);
		if (!folder) return 0;
		for await (const name of folder.keys()) bytes += (await (await folder.getFileHandle(name)).getFile()).size;
	} catch {
		// No stopped export yet, or one that went away meanwhile.
	}
	return bytes;
}

/** Lets go of every stopped export but the ones running now, to make room. */
export async function forgetKeptFrames({ storage = browserStorage(), locks = browserLocks() }: { storage?: ExportStorage; locks?: KeptLocks } = {}): Promise<void> {
	try {
		const folder = await (await storage?.getDirectory?.())?.getDirectoryHandle(FOLDER);
		if (!folder || !locks) return;
		const names: string[] = [];
		for await (const name of folder.keys()) names.push(name);
		await tidy({ folder, names, key: "", locks, now: Infinity });
	} catch {
		// There was none.
	}
}

export class KeptFrames {
	private parts: Part[] = [];
	private waiting: { packets: EncodedPacket[]; config: Config } | null = null;
	private config: Config | null = null;
	private writing: Promise<void> = Promise.resolve();
	private waitingBytes = 0;
	/** Takes no more packets. Parts already waiting are still written, unless one of them failed. */
	private off = false;
	private failed = false;

	private constructor(private readonly folder: Folder, private readonly key: string, private readonly fps: number, private readonly drainMs: number, private readonly unlock: () => void) {}

	/**
	 * What is kept for `key`, and the place to keep more. Null where the browser has no storage or locks for it,
	 * or another tab is making this very export.
	 */
	static async open({ key, fps, storage = browserStorage(), locks = browserLocks(), now = Date.now(), drainMs = DRAIN_MS }: {
		/** Letters, digits and "-" only. */
		key: string;
		fps: number;
		storage?: ExportStorage;
		locks?: KeptLocks;
		now?: number;
		drainMs?: number;
	}): Promise<KeptFrames | null> {
		if (!storage?.getDirectory || !locks?.request) return null;
		let unlock: (() => void) | undefined;
		try {
			const released = Promise.withResolvers<void>();
			const granted = Promise.withResolvers<boolean>();
			locks.request(LOCK_PREFIX + key, { ifAvailable: true }, (lock) => {
				granted.resolve(!!lock);
				return lock ? released.promise : undefined;
			}).catch(granted.reject);
			if (!(await granted.promise)) return null;
			unlock = () => released.resolve();
			const folder = await (await storage.getDirectory()).getDirectoryHandle(FOLDER, { create: true });
			const names: string[] = [];
			for await (const name of folder.keys()) names.push(name);
			await tidy({ folder, names, key, locks, now });
			const kept = new KeptFrames(folder, key, fps, drainMs, unlock);
			await kept.read(names.filter((name) => name.startsWith(`${key}.`)));
			return kept;
		} catch (error) {
			unlock?.();
			console.warn("This export cannot be continued if it stops.", error);
			return null;
		}
	}

	/** The frames kept: drawing goes on at this one. */
	get frames(): number {
		return this.parts.reduce((sum, { frames }) => sum + frames, 0);
	}

	/** The decoder settings of what is kept (null when nothing is). */
	get decoderConfig(): VideoDecoderConfig | null {
		const config = this.parts[0]?.header.config;
		return config ? { ...config, description: config.description && new Uint8Array(config.description) } as VideoDecoderConfig : null;
	}

	/** The kept packets, in the order they were encoded. Throws when a part cannot be read any more. */
	async *packets(): AsyncGenerator<EncodedPacket, void, undefined> {
		for (const { name, header, dataAt } of [...this.parts]) {
			const file = await (await this.folder.getFileHandle(name)).getFile();
			const data = new Uint8Array(await file.slice(dataAt).arrayBuffer());
			let at = 0;
			for (const [timestamp, duration, key, bytes] of header.packets) {
				yield new EncodedPacket(data.subarray(at, at + bytes), key ? "key" : "delta", timestamp, duration);
				at += bytes;
			}
		}
	}

	/** Takes a packet as it leaves the encoder; a full part goes to the disk by itself. */
	add(packet: EncodedPacket, meta?: EncodedVideoChunkMetadata): void {
		if (this.off) return;
		if (meta?.decoderConfig) this.config = storedConfig(meta.decoderConfig);
		const { waiting } = this;
		if (packet.type === "key" && waiting && packet.timestamp - waiting.packets[0].timestamp >= PART_SECONDS) {
			this.waiting = null;
			this.write(waiting);
		}
		if (this.waiting) this.waiting.packets.push(packet);
		else if (this.config && packet.type === "key") this.waiting = { packets: [packet], config: this.config };
	}

	/** The export stopped: what is on the disk stays for the next one, up to `before` (seconds) when given. Returns the frames kept. */
	async stop({ before }: { before?: number } = {}): Promise<number> {
		this.off = true;
		this.waiting = null;
		await waitAtMost(this.writing, this.drainMs);
		if (before !== undefined) {
			const gone: string[] = [];
			while (this.parts.length && this.frames > before * this.fps) gone.push(this.parts.pop()!.name);
			await waitAtMost(Promise.all(gone.map((name) => this.remove(name))), this.drainMs);
		}
		this.unlock();
		return this.frames;
	}

	/** Forgets what is kept, to start at frame 0. */
	async restart(): Promise<void> {
		await Promise.all(this.parts.splice(0).map(({ name }) => this.remove(name)));
	}

	/** The export is finished: nothing stays. */
	async finish(): Promise<void> {
		// Parts still waiting for the disk are not written any more.
		this.off = this.failed = true;
		this.waiting = null;
		await waitAtMost(this.writing.then(() => this.restart()), this.drainMs);
		this.unlock();
	}

	private async read(names: string[]) {
		const left = new Set(names);
		for (let index = 0; ; index++) {
			const name = `${this.key}.${index}`;
			const part = left.has(name) ? await readPart({ folder: this.folder, name }) : null;
			if (!part || !isRun({ packets: part.header.packets, first: this.frames, fps: this.fps })) break;
			this.parts.push({ ...part, frames: part.header.packets.length });
			left.delete(name);
		}
		for (const name of left) await this.remove(name);
	}

	private write({ packets, config }: { packets: EncodedPacket[]; config: Config }) {
		const size = packets.reduce((sum, { data }) => sum + data.byteLength, 0);
		// One part may always wait, however large.
		if (this.waitingBytes && this.waitingBytes + size > MAX_WAITING_BYTES) return void this.giveUp(new Error("The disk is slower than the export."));
		this.waitingBytes += size;
		this.writing = this.writing.then(async () => {
			try {
				if (this.failed) return;
				const header: PartHeader = { v: VERSION, config, packets: packets.map(({ timestamp, duration, type, data }) => [timestamp, duration, type === "key" ? 1 : 0, data.byteLength]) };
				if (!isRun({ packets: header.packets, first: this.frames, fps: this.fps })) throw new Error("The encoder left out a frame.");
				const name = `${this.key}.${this.parts.length}`;
				const head = new TextEncoder().encode(JSON.stringify(header));
				const bytes = new Uint8Array(4 + head.byteLength + size);
				new DataView(bytes.buffer).setUint32(0, head.byteLength);
				bytes.set(head, 4);
				let at = 4 + head.byteLength;
				for (const { data } of packets) {
					bytes.set(data, at);
					at += data.byteLength;
				}
				const handle = await this.folder.getFileHandle(name, { create: true });
				if (!handle.createWritable) throw new Error("This browser cannot write files in its storage.");
				const writer = (await handle.createWritable()).getWriter();
				await writer.write({ type: "write", data: bytes, position: 0 });
				await writer.close();
				this.parts.push({ name, header, dataAt: 4 + head.byteLength, frames: packets.length });
			} catch (error) {
				this.failed = true;
				await this.giveUp(error);
			} finally {
				this.waitingBytes -= size;
			}
		});
	}

	/** Keeps nothing more; what is on the disk stays. */
	private async giveUp(error: unknown) {
		this.off = true;
		this.waiting = null;
		console.warn("The rest of this export is not kept for continuing it.", error);
		// No room for both: the export itself comes first.
		if (error instanceof Error && error.name === "QuotaExceededError") await this.restart();
	}

	private async remove(name: string) {
		await this.folder.removeEntry(name).catch(() => {});
	}
}
