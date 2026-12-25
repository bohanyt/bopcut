// Packs of face stickers: folders `faces/<pack>` under the agent files folder, each with a pack.json that says what its
// pictures are, and one that is drawn here, so every character can have a face (model3d/face-mask.ts puts it on).
import { promises as fs } from "node:fs";
import path from "node:path";
import { createCanvas, Path2D } from "@napi-rs/canvas";
import { pngIsWhole, pngSize } from "@/model3d/blocky-character";
import { FACE_SLOTS, RESTS, type FacePack, type FaceSlot, type Sticker } from "@/model3d/face-mask";
import { nearest } from "./guide/ops";
import { agentFilesFolder } from "./voice";

/** The pack that is always there. */
export const BASIC = "basic";
const MOST_STICKERS = 400, MOST_BYTES = 2 * 1024 * 1024;
const FIELDS = ["file", "slot", "look", "side", "style", "size", "shift", "pupil"];
const NAME = /^[\w-]{1,32}$/;

const [INK, WHITE, DEEP, TONGUE, IRIS, TEAR] = ["#2a1b2d", "#fffaf0", "#5b1f33", "#f07a72", "#5a3424", "#7cc8f5"];
type Paint = { fill?: string; line?: string; wide?: number; d: string };
/** An eye as seen: the right one, its outer corner to the left. In hundredths of the distance between the eyes, y down. */
const ball = (rx: number, ry: number) => `M${-rx},0 A${rx},${ry} 0 1 1 ${rx},0 A${rx},${ry} 0 1 1 ${-rx},0 Z`;
const BALL = ball(27, 29);
/** A ball under a lid from one corner to the other. */
const lidded = (left: number, right: number): { under: string; paints: Paint[] } => ({ under: `M-60,${left} L60,${right} L60,60 L-60,60 Z`, paints: [{ d: BALL, fill: WHITE, line: INK, wide: 5 }, { d: `M-31,${left * 0.52 + right * 0.48 - (right - left) * 0.24} L31,${left * 0.48 + right * 0.52 + (right - left) * 0.24}`, line: INK, wide: 10 }] });
type Drawn = Omit<Sticker, "png"> & { paints: Paint[]; under?: string };
const eye = (look: string, more: { paints: Paint[]; under?: string }, pupil?: Sticker["pupil"]): Drawn => ({ slot: "eye", look, size: [0.84, 0.96], ...more, ...(pupil !== undefined && { pupil }) });
const mouth = (look: string, paints: Paint[], size: readonly [number, number] = [0.9, 0.6]): Drawn => ({ slot: "mouth", look, size, paints });
const lip = (d: string): Paint[] => [{ d, line: DEEP, wide: 6 }];
/** An open mouth: its outline, with teeth and a tongue inside. */
const gape = (d: string, teeth?: string, tongue?: string): Paint[] => [{ d, fill: DEEP }, ...(teeth ? [{ d: teeth, fill: WHITE }] : []), ...(tongue ? [{ d: tongue, fill: TONGUE }] : []), { d, line: INK, wide: 5 }];
const DRAWN: readonly Drawn[] = [
	eye("open", { paints: [{ d: BALL, fill: WHITE, line: INK, wide: 5 }, { d: "M-29,-8 Q-22,-31 2,-31 Q24,-30 28,-10", line: INK, wide: 8 }] }),
	eye("wide", { paints: [{ d: ball(31, 35), fill: WHITE, line: INK, wide: 5 }] }, [0, 0, 0.72]),
	eye("angry", lidded(-26, 2), [0, -0.08, 0.84]),
	eye("sad", lidded(2, -26), [0, -0.08, 0.84]),
	eye("sleepy", lidded(-3, -3), [0, -0.12, 0.8]),
	eye("closed", { paints: [{ d: "M-30,0 Q0,20 30,0", line: INK, wide: 9 }] }, false),
	eye("happy", { paints: [{ d: "M-30,10 Q0,-28 30,10", line: INK, wide: 9 }] }, false),
	eye("squeezed", { paints: [{ d: "M-24,-18 L20,0 L-24,18", line: INK, wide: 9 }] }, false),
	{ slot: "pupil", look: "open", size: [0.34, 0.4], paints: [{ d: ball(15, 18), fill: IRIS }, { d: ball(11, 14), fill: INK }, { d: "M-10,-8 A5,6 0 1 1 0,-8 A5,6 0 1 1 -10,-8 Z", fill: WHITE }, { d: "M3,9 A3,3 0 1 1 9,9 A3,3 0 1 1 3,9 Z", fill: WHITE }] },
	{ slot: "brow", look: "neutral", size: [0.72, 0.28], shift: [0, 0.1], paints: [{ d: "M-28,5 Q-4,-10 28,-1 Q29,5 23,6 Q-3,0 -28,5 Z", fill: INK }] },
	mouth("smile", lip("M-24,-5 Q0,17 24,-5")),
	mouth("flat", lip("M-18,0 L18,0")),
	mouth("sad", lip("M-22,8 Q0,-13 22,8")),
	mouth("worried", lip("M-26,3 Q-17,-9 -8,2 Q1,12 9,1 Q17,-9 26,3")),
	mouth("smug", lip("M-20,4 Q4,10 24,-8")),
	mouth("talk", gape("M-17,-9 Q0,-14 17,-9 Q15,15 0,16 Q-15,15 -17,-9 Z", "M-13,-9 Q0,-13 13,-9 L11,-4 L-11,-4 Z", "M-10,9 Q0,3 10,9 Q6,14 0,14 Q-6,14 -10,9 Z")),
	mouth("open", gape("M-21,-17 Q0,-26 21,-17 Q24,22 0,25 Q-24,22 -21,-17 Z", "M-16,-17 Q0,-24 16,-17 L15,-10 L-15,-10 Z", "M-15,14 Q0,3 15,14 Q9,22 0,22 Q-9,22 -15,14 Z")),
	mouth("o", gape("M-10,0 A10,13 0 1 1 10,0 A10,13 0 1 1 -10,0 Z")),
	mouth("grin", [{ d: "M-31,-11 Q0,-3 31,-11 Q24,16 0,17 Q-24,16 -31,-11 Z", fill: WHITE, line: INK, wide: 5 }, { d: "M-27,3 Q0,9 27,3", line: INK, wide: 2 }]),
	mouth("laugh", gape("M-31,-15 Q0,-8 31,-15 Q27,24 0,25 Q-27,24 -31,-15 Z", "M-27,-13 Q0,-7 27,-13 L25,-5 Q0,0 -25,-5 Z", "M-17,15 Q0,4 17,15 Q10,22 0,22 Q-10,22 -17,15 Z")),
	mouth("angry", [{ d: "M-26,10 Q0,-22 26,10 Q0,2 -26,10 Z", fill: WHITE, line: INK, wide: 6 }]),
	mouth("shout", gape("M-24,-20 Q0,-27 24,-20 L31,18 Q0,29 -31,18 Z", "M-20,-19 Q0,-25 20,-19 L21,-10 L-21,-10 Z", "M-19,16 Q0,2 19,16 Q0,23 -19,16 Z")),
	{ slot: "extra", look: "blush", size: [2.2, 0.5], shift: [0, -0.42], paints: [-78, 78].flatMap((x) => [-12, 0, 12].map((by) => ({ d: `M${x + by - 3},7 L${x + by + 3},-7`, line: "#d2413f", wide: 5 }))) },
	{ slot: "extra", look: "tears", size: [1.7, 0.9], shift: [0, -0.6], paints: [-52, 52].map((x) => ({ d: `M${x - 7},-38 Q${x - 10},10 ${x - 9},28 Q${x},40 ${x + 9},28 Q${x + 10},10 ${x + 7},-38 Z`, fill: TEAR, line: WHITE, wide: 3 })) },
	{ slot: "extra", look: "sweat", size: [0.3, 0.42], shift: [0.95, 0.42], paints: [{ d: "M0,-17 Q13,3 9,11 Q0,20 -9,11 Q-13,3 0,-17 Z", fill: TEAR, line: WHITE, wide: 3 }] },
];

/** A sticker's picture, its middle the middle of the paints. */
function draw({ size: [w, h], paints, under }: Drawn): Uint8Array {
	const wide = 384, canvas = createCanvas(wide, Math.round((wide * h) / w)), context = canvas.getContext("2d"), scale = wide / (w * 100);
	context.setTransform(scale, 0, 0, scale, canvas.width / 2, canvas.height / 2);
	context.lineCap = "round";
	context.lineJoin = "round";
	paints.forEach(({ d, fill, line, wide: width = 4 }, i) => {
		const shape = new Path2D(d);
		context.save();
		// The ball is only there under the lid; the lid itself is drawn whole.
		if (under && i === 0) context.clip(new Path2D(under));
		if (fill) { context.fillStyle = fill; context.fill(shape); }
		if (line) { context.strokeStyle = line; context.lineWidth = width; context.stroke(shape); }
		context.restore();
	});
	return new Uint8Array(canvas.toBuffer("image/png"));
}
let basic: FacePack | undefined;
const basicPack = (): FacePack => (basic ??= { stickers: DRAWN.map(({ paints, under, ...sticker }) => ({ ...sticker, png: draw({ ...sticker, paints, under }) })) });

const isPair = (value: unknown, least: number, most: number): value is [number, number] => Array.isArray(value) && value.length === 2 && value.every((each) => typeof each === "number" && each >= least && each <= most);

/** What the built-in pack has and these do not, so every feeling shows whatever somebody drew. */
const lacking = (stickers: readonly Sticker[]): Sticker[] => {
	const seen = ({ slot, look }: Sticker) => `${slot} ${slot !== "extra" && slot !== "mouth" && RESTS[slot].includes(look.toLowerCase()) ? "" : look.toLowerCase()}`, has = new Set(stickers.map(seen));
	return basicPack().stickers.filter((each) => !has.has(seen(each)));
};

/** The packs there are, and the styles of each. */
async function packFolders(filesRoot: string): Promise<{ folder: string; names: string[] }> {
	const { folder } = await agentFilesFolder(filesRoot, "faces");
	const names = (await fs.readdir(folder, { withFileTypes: true }).catch(() => [])).filter((entry) => entry.isDirectory() && NAME.test(entry.name)).map(({ name }) => name);
	return { folder, names: [BASIC, ...names.filter((name) => name !== BASIC)] };
}

/** `basic`, `mine`, or `mine/grandpa` for one style of a pack: its stickers, checked. */
export async function readFacePack(asked: string, filesRoot: string): Promise<{ pack: FacePack; style?: string }> {
	const [name, style, ...rest] = asked.split("/"), { folder, names } = await packFolders(filesRoot);
	if (rest.length || !names.includes(name)) {
		const near = nearest(name, names);
		throw new Error(`face: no pack ${JSON.stringify(asked)}${near ? ` (did you mean ${near}?)` : ""}. There is ${names.join(", ")}; a pack of your own is a folder faces/<name> with a pack.json, and pack/style takes one of its styles`);
	}
	const { only, ...pack } = name === BASIC ? { ...basicPack(), only: true } : await packOf(path.join(folder, name), name);
	const styles = [...new Set(pack.stickers.flatMap((each) => each.style ?? []))];
	if (style !== undefined && !styles.includes(style)) throw new Error(`face: ${name} has no style ${style}. ${styles.length ? `Pick one of ${styles.join(", ")}` : "It has only one; leave the style out"}`);
	return { pack: only ? pack : { ...pack, stickers: [...pack.stickers, ...lacking(pack.stickers.filter((each) => style === undefined || each.style === undefined || each.style === style))] }, ...(style !== undefined && { style }) };
}

async function packOf(folder: string, name: string): Promise<FacePack & { only: boolean }> {
	const label = `faces/${name}/pack.json`, text = await fs.readFile(path.join(folder, "pack.json"), "utf8").catch(() => { throw new Error(`${label} is missing`); });
	let json: { stickers?: unknown; places?: unknown; only?: unknown };
	try { json = JSON.parse(text) as typeof json; } catch (error) { throw new Error(`${label} is no JSON: ${(error as Error).message}`); }
	const problems: string[] = [], list = json && Array.isArray(json.stickers) ? json.stickers as Record<string, unknown>[] : [];
	if (!list.length || list.length > MOST_STICKERS) problems.push(`stickers: a list of 1 to ${MOST_STICKERS} {${FIELDS.join(", ")}}`);
	const places: FacePack["places"] = {};
	for (const [slot, place] of Object.entries((json?.places ?? {}) as Record<string, unknown>)) if ((FACE_SLOTS as readonly string[]).includes(slot) && isPair(place, -3, 3)) places[slot as FaceSlot] = place; else problems.push(`places.${slot}: a slot (${FACE_SLOTS.join(", ")}) with [to the side, up] in eye distances`);
	const pictures = new Map<string, Uint8Array>(), stickers: Sticker[] = [];
	for (const [i, raw] of list.slice(0, MOST_STICKERS).entries()) {
		const where = `stickers[${i}]`, { file, slot, look, side, style, size, shift, pupil } = raw ?? {}, before = problems.length;
		for (const key of Object.keys(raw ?? {})) if (!FIELDS.includes(key)) problems.push(`${where} has no ${key}: it takes ${FIELDS.join(", ")}`);
		if (!(FACE_SLOTS as readonly unknown[]).includes(slot)) problems.push(`${where}.slot: ${FACE_SLOTS.join(", ")}`);
		if (typeof look !== "string" || !NAME.test(look)) problems.push(`${where}.look: one word, such as open, angry or closed`);
		if (side !== undefined && side !== "R" && side !== "L") problems.push(`${where}.side: R or L, the character's own; leave it out for both`);
		if (style !== undefined && (typeof style !== "string" || !NAME.test(style))) problems.push(`${where}.style: one word`);
		if (!isPair(size, 0.02, 6)) problems.push(`${where}.size: [width, height] of the whole picture, in distances between the eyes`);
		if (shift !== undefined && !isPair(shift, -3, 3)) problems.push(`${where}.shift: [away from the nose, up], in distances between the eyes`);
		if (pupil !== undefined && pupil !== false && !(Array.isArray(pupil) && pupil.length === 3 && pupil.every((each) => typeof each === "number" && Math.abs(each) <= 3))) problems.push(`${where}.pupil: false for an eye without one, or [away from the nose, up, size]`);
		if (typeof file !== "string" || !/^[\w. -]+\.png$/i.test(file)) problems.push(`${where}.file: a PNG in the same folder`);
		else if (!pictures.has(file)) {
			const png = new Uint8Array(await fs.readFile(path.join(folder, file)).catch(() => new Uint8Array()));
			if (!png.length || png.length > MOST_BYTES || !pngSize(png) || !pngIsWhole(png)) problems.push(`${where}.file: ${file} ${png.length ? png.length > MOST_BYTES ? "is larger than 2 MB" : "is no whole PNG" : "is not there"}`);
			else pictures.set(file, png);
		}
		if (problems.length === before) stickers.push({ slot: slot as FaceSlot, look: look as string, png: pictures.get(file as string)!, size: size as [number, number], ...(side !== undefined && { side: side as "R" | "L" }), ...(style !== undefined && { style: style as string }), ...(shift !== undefined && { shift: shift as [number, number] }), ...(pupil !== undefined && { pupil: pupil as Sticker["pupil"] }) });
	}
	if (problems.length) throw new Error(`${label}: ${problems.slice(0, 12).join("; ")}${problems.length > 12 ? `; and ${problems.length - 12} more` : ""}`);
	return { stickers, places, only: json.only === true };
}
