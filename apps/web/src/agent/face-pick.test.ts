import { expect, test } from "bun:test";
import type { TimelineElement } from "@/timeline";
import { t, video } from "@/timeline/__tests__/compound-fixtures";
import { upsertAgentKeyframe } from "./compound-content";
import { feelingLooks, looksOf, pickFeeling, pickSticker, type Stickers, stickersOfCharacter, wearing } from "./face-pick";
import { motionClip } from "./motion-clip";

const own: Stickers = { eyes: { wide: "own", angry: "own", sad: "own", closed: "none", happy: "none" }, extras: ["tears", "blush"], mouths: ["Smile", "Angry", "Open", "Sad"], rest: "Mouth_Smile" };
const clip = (): TimelineElement => ({ ...video("ann", 0, 10), type: "image", params: {} }) as never;
const key = (element: TimelineElement, propertyPath: string, time: number, value: number | boolean) => upsertAgentKeyframe(element, { propertyPath, time, value: value as number, interpolation: "hold" }, { strict: true });
const z = (element: TimelineElement, part: string, time: number) => motionClip(element).valueAt(`part.${part}.positionZ`, time);
const keys = (element: TimelineElement, path: string) => ((element.animations?.[path] as unknown as { keys: { time: number; value: unknown }[] } | undefined)?.keys ?? []).map(({ time, value }) => [time, value]);
/** An acted clip: a blink at 2, an angry right eye from 4 to 6, and words at 1 and 5. */
const acted = () => {
	let element = clip();
	for (const [time, open, closed, angry] of [[0, true, 0, 0], [2, false, 0.0625, 0], [2.1, true, 0, 0], [4, false, 0, 0.0625], [5, false, 0.0625, 0], [5.1, false, 0, 0.0625], [6, true, 0, 0]] as const) {
		element = key(key(key(element, "part.EyeR.visible", time, open), "part.EyeR_closed.positionZ", time, closed), "part.EyeR_angry.positionZ", time, angry);
	}
	for (const at of [1, 5]) element = key(key(element, "part.Mouth.positionZ", at, 0.0625), "part.Mouth.positionZ", at + 0.4, 0);
	return key(element, "part.Mouth.positionZ", 0, 0);
};

test("a sticker is worn from the playhead on, and the one before it until then", () => {
	const picked = pickSticker(clip(), "eyeR", "angry", own, 3), worn = wearing(picked, "eyeR", own);
	expect([0, 2.9, 3, 9].map(worn)).toEqual(["open", "open", "angry", "angry"]);
	// The open eye and its pupil go, and the pupil of the angry one comes.
	expect(keys(picked, "part.EyeR.visible")).toEqual([[t(0), true], [t(3), false]]);
	expect(keys(picked, "part.PupilR_angry.visible")).toEqual([[t(0), false], [t(3), true]]);
	expect(z(picked, "PupilR_angry", 5)).toBe(0.0625);
	// The other eye stays as it was, and picking what is worn changes nothing.
	expect(wearing(picked, "eyeL", own)(5)).toBe("open");
	expect(pickSticker(picked, "eyeR", "angry", own, 4)).toBe(picked);
	expect([2.9, 3, 5].map(wearing(pickSticker(picked, "eyeR", "open", own, 5), "eyeR", own))).toEqual(["open", "angry", "open"]);
});

test("a pick ends where the clip changes that place itself, and blinks go on", () => {
	const start = acted();
	expect([1, 2.05, 4.5, 5.05, 7].map(wearing(start, "eyeR", own))).toEqual(["open", "open", "angry", "angry", "open"]);
	const sad = pickSticker(start, "eyeR", "sad", own, 1), worn = wearing(sad, "eyeR", own);
	expect([0.5, 1, 3, 4.5, 7].map(worn)).toEqual(["open", "sad", "sad", "angry", "open"]);
	expect([z(sad, "EyeR_closed", 2.05), z(sad, "EyeR_sad", 2.05), z(sad, "EyeR_sad", 3), z(sad, "EyeR_sad", 4.5)]).toEqual([0.0625, 0, 0.0625, 0]);
	// Eyes that are shut have no blink.
	const shut = pickSticker(start, "eyeR", "happy", own, 1);
	expect([z(shut, "EyeR_closed", 2.05), z(shut, "EyeR_happy", 2.05)]).toEqual([0, 0.0625]);
});

test("the mouth that opens with a word stays, and the picked one comes back after it", () => {
	const angry = pickSticker(acted(), "mouth", "Angry", own, 0.5);
	expect([0.7, 1.2, 2, 5.2, 9].map((time) => z(angry, "Mouth_Angry", time))).toEqual([0.0625, 0, 0.0625, 0, 0.0625]);
	expect(z(angry, "Mouth", 1.2)).toBe(0.0625);
	// The one at rest is behind neither.
	expect(keys(angry, "part.Mouth_Smile.visible").filter(([time]) => Number(time) >= t(0.5)).every(([, value]) => value === false)).toBe(true);
	expect([0.2, 1.2, 3].map(wearing(angry, "mouth", own))).toEqual(["Smile", "Angry", "Angry"]);
});

test("a feeling puts on both eyes, the mouth and the brows, and an extra comes and goes", () => {
	const angry = pickFeeling(clip(), "angry", own, 2);
	expect([wearing(angry, "eyeR", own)(3), wearing(angry, "eyeL", own)(3), wearing(angry, "mouth", own)(3)]).toEqual(["angry", "angry", "Angry"]);
	expect([1, 3].map((time) => motionClip(angry).valueAt("part.EyebrowL.rotationZ", time))).toEqual([0, 18]);
	expect(feelingLooks("neutral", own)).toEqual({ eyes: "open", mouth: "Smile" });
	const cried = pickSticker(pickSticker(clip(), "extra:tears", "on", own, 1), "extra:tears", "", own, 4);
	expect([0.5, 2, 5].map((time) => z(cried, "Extra_tears", time))).toEqual([0, 0.0625, 0]);
});

test("only a face of stickers has something to pick", () => {
	expect(stickersOfCharacter({ joints: new Set(["Head", "Mouth_Grin"]) })).toBeNull();
	expect(stickersOfCharacter({ joints: new Set(["Mouth", "Mouth_Smile", "Mouth_Open"]), rest: "Mouth_Smile", stickers: { eyes: { angry: "own" }, extras: [], gaze: [0, 0] } })).toEqual({ eyes: { angry: "own" }, extras: [], mouths: ["Smile", "Open"], rest: "Mouth_Smile" });
	expect([looksOf("eyeL", own)[0], looksOf("mouth", own)[0], looksOf("mouth", { ...own, rest: undefined })[0]]).toEqual(["open", "Smile", ""]);
});
