import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { cardName } from "./card-name";

test("a name that fits stays whole, without the extension twice", () => {
	expect(cardName("test-tone.wav")).toBe("test-tone.wav");
	expect(cardName("clip.mp4")).toBe("clip.mp4");
	// One character short of being worth shortening.
	expect(cardName("a-twenty-char-nm.mp4")).toBe("a-twenty-char-nm.mp4");
	expect(cardName("a-twenty-one-chars.mp4")).toBe("a-twenty-one-cha….mp4");
});

test("a long name keeps its start and its extension", () => {
	expect(cardName("interview-camera-two-take-3.webm")).toBe("interview-camera….webm");
	// No extension, or one too long to be one: the last three characters.
	expect(cardName("a-recording-without-an-extension")).toBe("a-recording-with…ion");
	expect(cardName("archive.backup-of-yesterday")).toBe("archive.backup-o…day");
});

test("the asset card shows the short name and keeps the full name for readers and the tooltip", () => {
	const source = readFileSync(new URL("./draggable-item.tsx", import.meta.url), "utf8");
	expect(source).toContain("{cardName(name)}");
	expect(source).toContain('<span className="sr-only">{name}</span>');
	expect(source).not.toContain("name.slice(0, 16)");
});
