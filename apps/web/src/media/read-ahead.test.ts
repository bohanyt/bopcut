import { expect, test } from "bun:test";
import { readAheadFor } from "./read-ahead";

const MIB = 1024 * 1024;
const sized = (...mib: number[]) => mib.map((size) => ({ size: size * MIB }));

test("small files are read six ahead, a large one near keeps it at two, others at three (#1637)", () => {
	expect(readAheadFor(sized(1, 1, 1, 1, 1, 1, 1, 1), 0)).toBe(6);
	expect(readAheadFor(sized(1, 1, 1, 1, 1, 1, 1, 1000), 0)).toBe(6);
	expect(readAheadFor(sized(1, 1, 1, 1, 1, 1, 1, 1000), 1)).toBe(2);
	expect(readAheadFor(sized(1, 100, 1, 1), 0)).toBe(3);
	expect(readAheadFor(sized(1000, 1000, 1000), 0)).toBe(2);
	// The last file has none after it.
	expect(readAheadFor(sized(1, 1), 1)).toBe(6);
});
