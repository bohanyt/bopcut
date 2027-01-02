// Projects with 3D scenes for these checks, as the editor saves them. All of it is made up.

import { T, place } from "../sources/projects.mjs";

export const keys = (...pairs) => ({ keys: pairs.map(([seconds, value], i) => ({ id: String(i), time: Math.round(seconds * T), value, segmentToNext: "linear", tangentMode: "flat" })) });
/** Settings with the names of places in full: `x`, `y`, `z`, `turnX` … */
const NAMES = { x: "transform.positionX", y: "transform.positionY", z: "transform.positionZ", turn: "transform.rotate", turnX: "transform.rotateX", turnY: "transform.rotateY", scaleX: "transform.scaleX", scaleY: "transform.scaleY", faces: "transform.faceCamera", casts: "transform.castShadow", receives: "transform.receiveShadow" };
const params = (some) => ({ ...place, ...Object.fromEntries(Object.entries(some).map(([name, value]) => [NAMES[name] ?? name, value])) });
const clip = (type, id, some, { start = 0, seconds = 4, ...more }) => ({ type, id, name: id, startTime: start * T, duration: seconds * T, trimStart: 0, trimEnd: 0, hidden: false, params: params(some), ...more });

export const image = (id, file, some = {}, more = {}) => clip("image", id, some, { mediaId: file, ...more });
export const model = (id, file, some = {}, more = {}) => image(id, file, { modelPlacement: "fit", ...some }, more);
export const graphic = (kind, id, some = {}, more = {}) => clip("graphic", id, some, { definitionId: kind, ...more });
export const camera = (some, more) => graphic("camera3d", "camera", some, more);
export const light = (id, some, more) => graphic("light3d", id, some, more);
export const ground = (some, more) => graphic("ground3d", "ground", some, more);
export const words = (id, content, some = {}, more = {}) => clip("text", id, { content, fontFamily: "Liberation Sans", fontSize: 20, color: "#ffffff", textAlign: "center", fontWeight: "bold", ...some }, more);
export const effect = (kind, some, more = {}) => ({ ...clip("effect", kind, {}, more), effectType: kind, params: some });
/** A mask with a sharp edge, in the middle of its layer unless `some` says another place. */
export const mask = (type, some) => ({ type, id: "m", params: { width: 0.5, height: 0.5, ...some } });

/** A project of one scene: `clips` from the lowest up, each on a track of its own; a list of them is one track. `isFlat`: not a 3D scene. `scenes`: `[id, clips, isFlat, size]` of each compound clip's own, `size` where it is another. */
export const scene = (clips, { isFlat = false, seconds = 4, background = "#203040", scenes = [], size = [640, 360] } = {}) => {
	const at = "2026-01-01T00:00:00.000Z";
	const one = (id, list, flat, isMain, own) => ({
		id,
		name: id,
		isMain,
		...(!flat && { space: "3d" }),
		...(own && { canvasSize: { width: own[0], height: own[1] } }),
		bookmarks: [],
		createdAt: at,
		updatedAt: at,
		tracks: {
			overlay: list.map((each, i) => ({ id: `${id}-${i}`, name: `${i}`, type: ["image", "compound"].includes([each].flat()[0].type) ? "video" : [each].flat()[0].type, hidden: false, muted: false, elements: [each].flat() })).reverse(),
			main: { id: `${id}-main`, name: "Main", type: "video", muted: false, hidden: false, elements: [] },
			audio: [],
		},
	});
	return JSON.stringify({
		version: 31,
		currentSceneId: "s1",
		metadata: { id: "p1", name: "made up", duration: seconds * T, createdAt: at, updatedAt: at },
		settings: { fps: { numerator: 30, denominator: 1 }, canvasSize: { width: size[0], height: size[1] }, background: { type: "color", color: background } },
		scenes: [one("s1", clips, isFlat, true), ...scenes.map(([id, list, flat, own]) => one(id, list, flat, false, own))],
	});
};
