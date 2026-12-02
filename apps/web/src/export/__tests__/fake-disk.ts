import type { StreamTargetChunk } from "mediabunny";
import type { ExportLocks, ExportStorage } from "../output-file";

/** The browser's private storage, in memory: writes go to a scratch copy that replaces the file when closed. */
export function fakeDisk({ failWrites = false }: { failWrites?: boolean } = {}) {
	const files = new Map<string, Uint8Array<ArrayBuffer>>();
	const folder = {
		// eslint-disable-next-line opencut/prefer-object-params -- the browser's API takes (name, options).
		getFileHandle: async (name: string, options?: { create?: boolean }) => {
			if (!files.has(name)) {
				if (!options?.create) throw new DOMException("missing", "NotFoundError");
				files.set(name, new Uint8Array(0));
			}
			return {
				getFile: async () => new File([files.get(name) ?? new Uint8Array(0)], name),
				createWritable: async () => {
					let data = new Uint8Array(0);
					return new WritableStream<StreamTargetChunk>({
						write: ({ data: chunk, position }) => {
							if (failWrites) throw new DOMException("over quota", "QuotaExceededError");
							if (position + chunk.byteLength > data.byteLength) {
								const grown = new Uint8Array(position + chunk.byteLength);
								grown.set(data);
								data = grown;
							}
							data.set(chunk, position);
						},
						close: () => {
							if (files.has(name)) files.set(name, data);
						},
					});
				},
			};
		},
		removeEntry: async (name: string) => {
			if (!files.delete(name)) throw new DOMException("missing", "NotFoundError");
		},
		keys: async function* () {
			yield* [...files.keys()];
		},
	};
	const storage: ExportStorage = { getDirectory: async () => ({ getDirectoryHandle: async () => folder }) };
	return { storage, files };
}

/** Web Locks shared by the tabs of one test. */
export function fakeLocks() {
	const held = new Set<string>();
	const locks: ExportLocks = {
		// eslint-disable-next-line opencut/prefer-object-params -- the browser's API takes (name, callback).
		request: async (name, callback) => {
			held.add(name);
			try {
				return await callback();
			} finally {
				held.delete(name);
			}
		},
		query: async () => ({ held: [...held].map((name) => ({ name })) }),
	};
	return { locks, held };
}
