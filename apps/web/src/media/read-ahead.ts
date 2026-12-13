const MIB = 1024 * 1024;
/** Files this small read quickly and hold little: photos, short parts of a recording. */
const SMALL_FILE_BYTES = 64 * MIB;
/** A file this large holds memory and a decoder while it is read: few are read ahead near one. */
const LARGE_FILE_BYTES = 256 * MIB;
const MOST_AHEAD = 6;

/**
 * How many files after `index` to read while that one is saved, when several are imported at once:
 * 6 among small files, 2 when a large one is near, 3 otherwise.
 */
export function readAheadFor(files: readonly { size: number }[], index: number): number {
	const next = files.slice(index + 1, index + 1 + MOST_AHEAD);
	if (next.some(({ size }) => size > LARGE_FILE_BYTES)) return 2;
	if (next.every(({ size }) => size < SMALL_FILE_BYTES)) return MOST_AHEAD;
	return 3;
}
