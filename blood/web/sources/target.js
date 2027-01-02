// Where an export writes: the file a person chose, a stream, or the memory. Whatever goes wrong, no half file is left.

import { writesInWindow } from "../in-window.js";

/** Takes the file away that was made for an export that wrote nothing into it. Another page may have exported to it meanwhile: that film stays. */
export async function dropEmpty(file) {
	try {
		if ((await file?.getFile())?.size === 0) await file.remove?.();
	} catch {
		// It stays empty where the person chose it.
	}
}

/** `file`: the handle of a file. `writable`: a stream that takes `{ type: "write", position, data }` and, when an export begins once more, `{ type: "truncate", size }`. Neither: memory. */
export async function openTarget({ file = null, writable = null } = {}) {
	// A file that is empty now was made for this export: it goes again when the export does not end well.
	const isNew = file ? (await file.getFile()).size === 0 : false;
	const thrownAway = async () => {
		if (isNew) await dropEmpty(file);
	};
	await writesInWindow(file);
	const stream = file
		? await file.createWritable().catch(async (e) => {
				await thrownAway();
				throw e;
			})
		: writable;
	/** Does it, and says in plain words when the disk takes no more. */
	const onDisk = (work) =>
		Promise.resolve(work).catch((error) => {
			throw error?.name === "QuotaExceededError" ? Error("The disk is full.", { cause: error }) : error;
		});
	const writer = stream?.getWriter ? stream.getWriter() : null;
	const parts = [];
	return {
		isMemory: !stream,
		/** The bytes so far. */
		size: 0,
		async write(position, data) {
			this.size = Math.max(this.size, position + data.byteLength);
			if (!stream) return void parts.push([position, data.slice()]);
			const chunk = { type: "write", position, data };
			await onDisk(writer ? writer.write(chunk) : stream.write(chunk));
		},
		/** The export begins once more from nothing. */
		async again() {
			parts.length = 0;
			if (stream && this.size) await onDisk(writer ? writer.write({ type: "truncate", size: 0 }) : stream.write({ type: "truncate", size: 0 }));
			this.size = 0;
		},
		/** The export is whole: the file is closed. What was kept in memory comes back, else null. */
		async close() {
			if (stream) {
				await onDisk(writer ? writer.close() : stream.close?.());
				return null;
			}
			const bytes = new Uint8Array(this.size);
			for (const [position, data] of parts) bytes.set(data, position);
			return bytes;
		},
		/** The export did not end well: the stream is given up, never closed. */
		async giveUp(reason) {
			parts.length = 0;
			if (writer) await writer.abort(reason).catch(() => {});
			else await stream?.abort?.(reason)?.catch?.(() => {});
			await thrownAway();
		},
	};
}
