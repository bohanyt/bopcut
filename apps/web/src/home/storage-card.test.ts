import { expect, test } from "bun:test";
import { formatBytes } from "./storage-card";

test("sizes read as Explorer lists them: steps of 1024, one decimal from megabytes up, in the page's language", () => {
	expect(formatBytes(0, "en")).toBe("0 bytes");
	expect(formatBytes(1536, "en")).toBe("2 kB");
	expect(formatBytes(3 * 1024 ** 2, "en")).toBe("3 MB");
	expect(formatBytes(1.5 * 1024 ** 3, "en")).toBe("1.5 GB");
	expect(formatBytes(1.5 * 1024 ** 3, "id")).toBe("1,5 GB");
	expect(formatBytes(2 * 1024 ** 4, "en")).toBe("2 TB");
});
