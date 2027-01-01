// The take being recorded, written to the browser's storage as it is said. Samples only in memory were gone when
// the page closed in the middle of a line (a reload, a crash, a flat battery): now the editor offers them again
// when the project is opened. A take that reached the project, or that nobody wants, is removed.
import type { MediaTime } from "@/wasm";

export type TakeInfo = {
	projectId: string;
	sceneId: string;
	startTime: MediaTime;
	sampleRate: number;
	/** Samples to leave off at the start. */
	trimFrames: number;
	/** The script line on screen when it began. */
	scriptFrom: string | null;
};
/** A take in storage. Nothing here throws: recording goes on when storage is blocked or full. */
export type KeptTake = {
	add(samples: readonly Int16Array<ArrayBuffer>[]): Promise<void>;
	remove(): Promise<void>;
	/** Leaves it in storage, for another page or another time. */
	release(): void;
};
/** `partial`: storage took no more before the page closed, so its end is missing. */
export type FoundTake = { info: TakeInfo; chunks: Int16Array<ArrayBuffer>[]; partial: boolean; kept: KeptTake };
export type UnfinishedTakes = {
	start(info: TakeInfo): KeptTake;
	/** The newest take of a project that no open page is recording, held for this page. */
	find(projectId: string): Promise<FoundTake | null>;
};

type Row = TakeInfo & { id: string; begun: number; partial?: boolean };
type Piece = { takeId: string; samples: Int16Array<ArrayBuffer> };

const NAME = "bopcut-unfinished-takes";
const TAKES = "takes";
const PIECES = "pieces";
const OF_TAKE = "takeId";
const LOCK = "bopcut-unfinished-take:";
/** Nobody came back for it. */
const FORGOTTEN_MS = 30 * 24 * 60 * 60_000;

const settled = <T>(request: IDBRequest<T>) => new Promise<T>((resolve, reject) => {
	request.onsuccess = () => resolve(request.result);
	request.onerror = () => reject(request.error);
});
const written = (transaction: IDBTransaction) => new Promise<void>((resolve, reject) => {
	transaction.oncomplete = () => resolve();
	transaction.onabort = transaction.onerror = () => reject(transaction.error);
});

let database: Promise<IDBDatabase> | null = null;
function open(): Promise<IDBDatabase> {
	if (database) return database;
	const request = indexedDB.open(NAME, 1);
	request.onupgradeneeded = () => {
		request.result.createObjectStore(TAKES, { keyPath: "id" });
		request.result.createObjectStore(PIECES, { autoIncrement: true }).createIndex(OF_TAKE, OF_TAKE);
	};
	const opening = settled(request);
	database = opening;
	const forget = () => { if (database === opening) database = null; };
	opening.then((db) => {
		db.onclose = forget;
		db.onversionchange = () => { db.close(); forget(); };
	}, forget);
	return opening;
}

/** Marks a take as in use by this page until the returned function is called; null when another page has it. */
async function hold(id: string): Promise<(() => void) | null> {
	const released = Promise.withResolvers<void>();
	const granted = Promise.withResolvers<boolean>();
	navigator.locks.request(LOCK + id, { ifAvailable: true }, (lock) => {
		granted.resolve(!!lock);
		return lock ? released.promise : undefined;
	}).catch(granted.reject);
	return (await granted.promise) ? () => released.resolve() : null;
}

async function erase(id: string): Promise<void> {
	const transaction = (await open()).transaction([TAKES, PIECES], "readwrite");
	transaction.objectStore(TAKES).delete(id);
	const pieces = transaction.objectStore(PIECES);
	const keys = pieces.index(OF_TAKE).getAllKeys(id);
	keys.onsuccess = () => { for (const key of keys.result) pieces.delete(key); };
	await written(transaction);
}

/** Notes that what follows of a take is not in storage. A full disk may refuse this too. */
async function markPartial(id: string): Promise<void> {
	const transaction = (await open()).transaction(TAKES, "readwrite");
	const takes = transaction.objectStore(TAKES);
	const row: IDBRequest<Row | undefined> = takes.get(id);
	row.onsuccess = () => { if (row.result) takes.put({ ...row.result, partial: true }); };
	await written(transaction);
}

/** Writes come one after another; after the first that fails nothing more is written, so no hole is left in the sound. */
function keep(id: string, begin: () => Promise<(() => void) | null | undefined>): KeptTake {
	let failed = false;
	let release: (() => void) | null | undefined;
	let last: Promise<void> = begin().then((held) => { release = held; }).catch((error) => {
		failed = true;
		console.warn("An unfinished take is not kept:", error);
	});
	return {
		add: (chunks) => last = last.then(async () => {
			const frames = chunks.reduce((sum, chunk) => sum + chunk.length, 0);
			if (failed || !frames) return;
			const samples = new Int16Array(frames);
			let at = 0;
			for (const chunk of chunks) { samples.set(chunk, at); at += chunk.length; }
			const transaction = (await open()).transaction(PIECES, "readwrite");
			transaction.objectStore(PIECES).add({ takeId: id, samples } satisfies Piece);
			await written(transaction);
		}).catch((error) => {
			failed = true;
			console.warn("An unfinished take is not kept:", error);
			return markPartial(id).catch(() => {});
		}),
		remove: () => last = last.then(() => erase(id)).catch(() => {}).then(() => release?.()),
		release: () => void last.then(() => release?.()),
	};
}

export const unfinishedTakes: UnfinishedTakes = {
	start(info) {
		const id = crypto.randomUUID();
		return keep(id, async () => {
			const release = await hold(id);
			const transaction = (await open()).transaction(TAKES, "readwrite");
			transaction.objectStore(TAKES).put({ ...info, id, begun: Date.now() } satisfies Row);
			await written(transaction);
			return release;
		});
	},
	async find(projectId) {
		try {
			// Nothing was ever recorded here: no database is made by looking.
			if (typeof indexedDB === "undefined" || !(await indexedDB.databases()).some(({ name }) => name === NAME)) return null;
			const rows: Row[] = await settled((await open()).transaction(TAKES).objectStore(TAKES).getAll());
			for (const row of rows.sort((a, b) => b.begun - a.begun)) {
				const isOld = Date.now() - row.begun > FORGOTTEN_MS;
				if (!isOld && row.projectId !== projectId) continue;
				const release = await hold(row.id);
				if (!release) continue;
				const pieces: Piece[] = isOld ? [] : await settled((await open()).transaction(PIECES).objectStore(PIECES).index(OF_TAKE).getAll(row.id));
				if (!pieces.length) {
					await erase(row.id);
					release();
					continue;
				}
				const { id, begun: _, partial = false, ...info } = row;
				return { info, partial, chunks: pieces.map(({ samples }) => samples), kept: keep(id, async () => release) };
			}
		} catch (error) {
			console.warn("Unfinished takes could not be read:", error);
		}
		return null;
	},
};
