import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";

test("a track's menu locks and unlocks it, since the row's lock toggle is hover-only on a touch screen", () => {
	const source = readFileSync(new URL("./index.tsx", import.meta.url), "utf8");
	const menu = source.slice(source.indexOf("timeline.pasteElements"), source.indexOf("timeline.deleteTrack"));
	expect(menu).toContain("data-track-lock");
	expect(menu).toContain("timeline.toggleTrackLock({ trackId: track.id })");
	expect(menu).toContain('track.locked ? t("timeline.unlockTrack") : t("timeline.lockTrack")');
	// The toggle itself stays hidden on a touch screen while off, which is why the menu has it.
	expect(source).toContain("pointer-coarse:hidden");
});
