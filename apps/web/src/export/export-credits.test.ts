import { expect, test } from "bun:test";
import type { MediaCredit } from "@/sounds/sound-credit";
import { creditsToGive, readMediaCredit } from "@/sounds/sound-credit";
import { audio, fixture, scene, t, video } from "@/timeline/__tests__/compound-fixtures";
import { exportCredits } from "./export-credits";

const credit = (line: string, extra: Partial<MediaCredit> = {}): MediaCredit =>
	({ license: "CC BY 4.0", attributionRequired: true, shareAlike: false, credit: line, ...extra });

test("the lines a video needs: CC BY and CC BY-SA, each once, in the order they play, inside compound clips too", () => {
	const [root] = fixture();
	root.tracks.main.elements = [video("cam", 0, 10)];
	root.tracks.audio = [{ id: "t-sfx", name: "Sounds", type: "audio", muted: false, elements: [
		audio("boom", 6, 1), audio("whoosh", 2, 1), audio("boom-again", 8, 1), audio("free", 1, 1),
	] }];
	// A compound clip from 4 s that plays a song inside it.
	root.tracks.overlay = [{ id: "t-compound", name: "Compound", type: "video", muted: false, hidden: false, elements: [
		{ ...video("group", 4, 2), type: "compound", sceneId: "inner" } as never,
	] } as never];
	const inner = scene("inner", { overlay: [], main: { ...root.tracks.main, elements: [] }, audio: [
		{ id: "t-song", name: "Song", type: "audio", muted: false, elements: [audio("song", 0, 2)] },
	] }, { kind: "compound" } as never);
	const assets = [
		{ id: "media-cam" },
		{ id: "media-boom", credit: credit('"Boom" by Ann, CC BY 4.0') },
		{ id: "media-boom-again", credit: credit('"Boom" by Ann, CC BY 4.0') },
		{ id: "media-whoosh", credit: credit('"Whoosh" by Kinoton, CC BY 4.0') },
		{ id: "media-free", credit: credit('"Free" by Bo, CC0 1.0', { license: "CC0 1.0", attributionRequired: false }) },
		{ id: "media-song", credit: credit('"Le piano" by Cy, CC BY-SA 4.0', { license: "CC BY-SA 4.0", shareAlike: true }) },
		{ id: "media-unused", credit: credit('"Unused" by Di, CC BY 4.0') },
	];
	expect(exportCredits({ root, scenes: [root, inner], assets })).toEqual({
		lines: ['"Whoosh" by Kinoton, CC BY 4.0', '"Le piano" by Cy, CC BY-SA 4.0', '"Boom" by Ann, CC BY 4.0'],
		shareAlike: true,
	});
	// Not heard, so not credited: a muted track, a muted clip, a clip inside a muted compound clip, no sound at all.
	const muted = structuredClone(root);
	muted.tracks.audio[0].muted = true;
	expect(exportCredits({ root: muted, scenes: [muted, inner], assets }).lines).toEqual(['"Le piano" by Cy, CC BY-SA 4.0']);
	const quiet = structuredClone(root);
	quiet.tracks.audio[0].elements = quiet.tracks.audio[0].elements.map((element) => element.id === "whoosh" ? { ...element, params: { ...element.params, muted: true } } : element) as never;
	(quiet.tracks.overlay[0].elements[0] as { params: Record<string, unknown> }).params.muted = true;
	expect(exportCredits({ root: quiet, scenes: [quiet, inner], assets })).toEqual({ lines: ['"Boom" by Ann, CC BY 4.0'], shareAlike: false });
	expect(exportCredits({ root, scenes: [root, inner], assets, audio: false })).toEqual({ lines: [], shareAlike: false });
	// Of a part, only what is in it.
	expect(exportCredits({ root, scenes: [root, inner], assets, part: { start: t(3), end: t(5) } }).lines).toEqual(['"Le piano" by Cy, CC BY-SA 4.0']);
	// Without a sound that asks for credit, nothing.
	expect(exportCredits({ root, scenes: [root, inner], assets: [{ id: "media-free", credit: assets[4].credit }] })).toEqual({ lines: [], shareAlike: false });
});

test("a picture is credited where it is seen, also in an export without sound and on a muted track", () => {
	const [root] = fixture();
	const still = (id: string) => ({ ...video(id, 0, 4), type: "image" });
	root.tracks.main.elements = [];
	root.tracks.audio = [];
	root.tracks.overlay = [
		{ id: "t-a", name: "A", type: "video", muted: true, hidden: false, elements: [still("logo")] } as never,
		{ id: "t-b", name: "B", type: "video", muted: false, hidden: true, elements: [still("unseen")] } as never,
	];
	const assets = ["logo", "unseen"].map((id) => ({ id: `media-${id}`, credit: credit(`"${id}" by Ann, CC BY 4.0`) }));
	for (const audio of [true, false]) expect(exportCredits({ root, scenes: [root], assets, audio }).lines).toEqual(['"logo" by Ann, CC BY 4.0']);
	// Only the sound shows no picture.
	expect(exportCredits({ root, scenes: [root], assets, picture: false }).lines).toEqual([]);
});

test("a stored credit is read only when it is one; its page only when it is a web link", () => {
	const stored = { ...credit("line"), title: "  Deep Whoosh  ", pageUrl: "https://freesound.org/s/1", extra: "dropped" };
	expect(readMediaCredit(stored)).toEqual({ ...credit("line"), title: "Deep Whoosh", pageUrl: "https://freesound.org/s/1" });
	expect(readMediaCredit({ ...stored, pageUrl: "javascript:alert(1)" })).not.toHaveProperty("pageUrl");
	expect(readMediaCredit({ license: "CC BY 4.0" })).toBeUndefined();
	expect(readMediaCredit({ ...stored, credit: "x".repeat(5000) })).toBeUndefined();
	expect(readMediaCredit(null)).toBeUndefined();
	expect(creditsToGive([undefined, credit("a"), credit("a"), credit("b", { attributionRequired: false })])).toEqual({ lines: ["a"], shareAlike: false });
});
