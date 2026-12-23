import { expect, test } from "bun:test";
import { arrangeClipMenu } from "./clip-menu-layout";

/** The menu as text: parts by " | ", a group as "edit(a b / c)" (with ! when it is off). */
function menu(keys: string, { many = false, locked = false, off = "", style }: { many?: boolean; locked?: boolean; off?: string; style?: "capcut" } = {}) {
	return arrangeClipMenu({ has: new Set(keys.split(" ")), off: new Set(off.split(" ")), many, locked, style })
		.filter((part) => part.length > 0)
		.map((part) => part.map((entry) => typeof entry === "string" ? entry
			: `${entry.group}${entry.off ? "!" : ""}(${entry.parts.filter((keys) => keys.length > 0).map((keys) => keys.join(" ")).join(" / ")})`).join(" "))
		.join(" | ");
}
const ALWAYS = "split cut copy duplicate lock compound agent-check delete";
const VIDEO = `${ALWAYS} mute visibility transition attach split-shots slow-down reverse fine-trim put-in-3d-scene split-layout follow-face remove-area stabilize source-audio normalize denoise clean-voice reveal replace save-template`;

test("a video's most-used items are one press away, the rest is in five groups", () => {
	expect(menu(`${VIDEO} cutout upscale separate`)).toBe([
		"split cut copy duplicate", "mute visibility lock",
		"transition attach edit(split-shots slow-down reverse fine-trim compound put-in-3d-scene) picture(split-layout follow-face remove-area stabilize) sound(clean-voice source-audio normalize denoise) ai(cutout upscale separate / agent-check) file(reveal replace save-template)",
		"delete",
	].join(" | "));
	// After another clip was copied.
	expect(menu(`${VIDEO} paste-attributes`)).toStartWith("split cut copy paste-attributes duplicate | ");
	// Its file is missing.
	expect(menu(`${VIDEO} relink`)).toStartWith("relink | split cut copy duplicate | ");
});

test("a group of one item is that item; AI stays a group, so nothing moves when the server answers", () => {
	const text = `${ALWAYS} visibility transition attach slow-down fine-trim keyframes save-template`;
	expect(menu(text)).toBe("split cut copy duplicate | visibility lock | transition attach edit(slow-down fine-trim compound) keyframes ai(agent-check) save-template | delete");
	expect(menu(`${text} read-aloud`)).toContain("ai(read-aloud / agent-check)");
	// A few choices under one name are more than one item.
	expect(menu(`${ALWAYS} normalize`)).toContain("sound(normalize)");
	expect(menu(`${ALWAYS} duck-music`)).toContain(" duck-music ai(");
});

test("a compound clip opens first; a piece of a multicam clip then has its angle", () => {
	expect(menu(`${ALWAYS} open-compound break-apart transition attach normalize save-template`)).toBe(
		"open-compound | split cut copy duplicate | lock | transition attach edit(compound break-apart) sound(normalize) ai(agent-check) save-template | delete");
	expect(menu(`${ALWAYS} open-compound angle make-normal`)).toBe("open-compound angle | split cut copy duplicate | lock | edit(compound make-normal) ai(agent-check) | delete");
});

test("several clips: what puts them together is in the first level", () => {
	const keys = `${ALWAYS} group line-up create-multicam mute visibility attach detach slow-down fine-trim normalize save-template`;
	expect(menu(keys, { many: true })).toBe(
		"split cut copy duplicate | group compound line-up create-multicam | mute visibility lock | attach detach edit(slow-down fine-trim) sound(normalize) ai(agent-check) save-template | delete");
	// One clip of a group: in Edit.
	expect(menu(`${ALWAYS} ungroup`)).toContain("edit(ungroup compound)");
});

test("CapCut's menu has Delete beside Copy and Cut, and more of its items one press away", () => {
	expect(menu(`${VIDEO} paste-attributes`, { style: "capcut" })).toBe([
		"copy cut delete paste-attributes duplicate", "compound", "split split-shots source-audio replace", "mute visibility lock",
		"transition attach edit(slow-down reverse fine-trim put-in-3d-scene) picture(split-layout follow-face remove-area stabilize) sound(clean-voice normalize denoise) ai(agent-check) file(reveal save-template)",
	].join(" | "));
	expect(menu(`${ALWAYS} group line-up`, { many: true, style: "capcut" })).toStartWith("copy cut delete duplicate | group compound line-up | split | ");
	expect(menu(VIDEO, { locked: true, style: "capcut" })).toStartWith("lock | copy cut delete duplicate | ");
});

test("a locked clip is unlocked from the first row, and a group with nothing left to do is off", () => {
	const off = "split cut delete mute visibility split-shots slow-down reverse fine-trim compound put-in-3d-scene clean-voice source-audio normalize denoise replace";
	expect(menu(VIDEO, { locked: true, off })).toStartWith("lock | split cut copy duplicate | mute visibility | ");
	const groups = menu(VIDEO, { locked: true, off });
	for (const group of ["edit!(", "sound!(", "picture(", "ai(", "file("]) expect(groups).toContain(group);
	// Only its track is: the clip's own lock stays where it was.
	expect(menu(`${VIDEO} track-locked`, { off })).toStartWith("track-locked | split cut copy duplicate | mute visibility lock | ");
});
