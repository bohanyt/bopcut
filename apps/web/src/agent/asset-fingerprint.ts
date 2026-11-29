// A media file's fingerprint for asset facts: its size and its first and last megabyte, hashed (the
// whole file when it is small). The same bytes give the same fingerprint in every project (server and
// scripts only: it uses node:crypto and node:fs).
import { createHash } from "node:crypto";
import { promises as fs } from "node:fs";

/** Bytes read from each end of a file. */
export const FINGERPRINT_EDGE = 1024 * 1024;

export function fingerprintBytes(size: number, head: Uint8Array, tail: Uint8Array): string {
	const hash = createHash("sha256");
	hash.update(String(size));
	hash.update(head);
	hash.update(tail);
	return `fp:${hash.digest("hex").slice(0, 24)}`;
}

/** The fingerprint of a file on disk, reading only its ends. */
export async function fingerprintFile(file: string): Promise<string> {
	const handle = await fs.open(file, "r");
	try {
		const { size } = await handle.stat();
		if (size <= 2 * FINGERPRINT_EDGE) {
			const whole = new Uint8Array(size);
			await handle.read(whole, 0, size, 0);
			return fingerprintBytes(size, whole, new Uint8Array());
		}
		const head = new Uint8Array(FINGERPRINT_EDGE);
		const tail = new Uint8Array(FINGERPRINT_EDGE);
		await handle.read(head, 0, FINGERPRINT_EDGE, 0);
		await handle.read(tail, 0, FINGERPRINT_EDGE, size - FINGERPRINT_EDGE);
		return fingerprintBytes(size, head, tail);
	} finally {
		await handle.close();
	}
}
