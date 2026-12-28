// What a project means, without what may differ between two editors that did the same: ids, the order of names,
// dates, and settings that are written out though they are as nobody set them. A clip that is pointed at is
// named by its track and its start instead of its id.
import { readFileSync } from "node:fs";

/** The settings nobody set, by what they belong to: `text`, `effect blur`, `mask box`, … (picture/defaults.blood). */
const usual = (() => {
	const lists = {};
	const page = readFileSync(new URL("../../picture/defaults.blood", import.meta.url), "utf8");
	for (const [, name, body] of page.matchAll(/priv const (\w+): \[Setting; \d+\] = \[\n([\s\S]*?)\n\]/g)) {
		const list = (lists[name.toLowerCase().replace("_", " ").replaceAll("_", "-")] = {});
		for (const [, key, kind, value] of body.matchAll(/key: "([^"]+)", rest: \.(\w+)\((.*?)\)(?:,| })/g))
			list[key] = kind === "Text" ? JSON.parse(value) : kind === "Number" ? Number(value) : value === "true";
	}
	return lists;
})();
const SEEN = {
	"transform.positionX": 0, "transform.positionY": 0, "transform.scaleX": 1, "transform.scaleY": 1, "transform.rotate": 0,
	"shake.intensity": 0, "shake.frequency": 8, "shake.rotation": 0, "shake.seed": 1,
	motionBlur: false, opacity: 1, blendMode: "normal",
	"animation.in": "none", "animation.out": "none",
};
const HEARD = { volume: 0, fadeIn: 0, fadeOut: 0, muted: false, pitch: 0, audioEffect: "none", audioEffectAmount: 50 };
const BOX = ["rectangle", "ellipse", "heart", "diamond", "star"];
const of = {
	clip: (clip) => ({ ...SEEN, ...HEARD, ...(clip.type === "text" && usual.text), ...(clip.type === "effect" && usual[`effect ${clip.effectType}`]) }),
	effect: (type) => usual[`effect ${type}`] ?? {},
	mask: (type) => usual[`mask ${BOX.includes(type) ? "box" : type}`] ?? {},
};

const same = (a, b) => (typeof a === "number" && typeof b === "number" ? Math.abs(a - b) <= 1e-6 * Math.max(1, Math.abs(a)) : a === b);
const without = (params = {}, rest) => Object.fromEntries(Object.entries(params).filter(([key, value]) => !(key in rest && same(value, rest[key]))));

/** Fields that are told in another way below, or that mean nothing for the picture and the sound. */
const TOLD = new Set(["id", "agentId", "type", "startTime", "params", "effects", "masks", "animations", "elements", "transitionOf", "transitionFrom", "captionOf", "attachTo", "sceneId", "humanFields", "human"]);

export function meaning(project) {
	const scene = project.scenes.find((s) => s.isMain) ?? project.scenes[0];
	const { fps, canvasSize, background } = project.settings;
	return { fps, canvasSize, background, tracks: tracksOf(project, scene, 0) };
}

function tracksOf(project, scene, depth) {
	if (!scene || depth > 8) return null;
	const rows = [...scene.tracks.overlay.map((t, i) => [`over ${i + 1}`, t]), ["main", scene.tracks.main], ...scene.tracks.audio.map((t, i) => [`sound ${i + 1}`, t])];
	const where = new Map();
	for (const [place, track] of rows) for (const clip of track.elements) where.set(clip.id, `${place} at ${seconds(clip.startTime)}`);
	const point = (id) => (id === undefined || id === null ? undefined : (where.get(id) ?? "a clip that is not there"));
	// A track without clips says nothing, and only the first editor's tidying decides whether it stays.
	return rows
		.filter(([place, track]) => place === "main" || track.elements.length)
		.map(([place, track]) => ({
			place: place.split(" ")[0], name: track.name, type: track.type, muted: !!track.muted, hidden: !!track.hidden, locked: !!track.locked,
			clips: [...track.elements].sort((a, b) => a.startTime - b.startTime).map((clip) => clipOf(project, clip, point, depth)),
		}));
}

export const seconds = (ticks) => Math.round((ticks / 120000) * 1e4) / 1e4;

function clipOf(project, clip, point, depth) {
	const told = { type: clip.type, start: clip.startTime };
	for (const [name, value] of Object.entries(clip)) if (!TOLD.has(name) && value !== null && value !== false && value !== undefined) told[name] = value;
	if (clip.retime?.rate === 1 && Object.keys(clip.retime).length === 1) delete told.retime;
	if (clip.caption) told.caption = { ...clip.caption, approximate: !!clip.caption.approximate };
	told.params = without(clip.params, of.clip(clip));
	const names = new Map();
	const list = (items, kind) =>
		(items ?? []).map((one, i) => {
			names.set(one.id, `${one.type} ${i + 1}`);
			return { type: one.type, ...(one.enabled === false && { off: true }), ...(one.mode && one.mode !== "add" && { mode: one.mode }), params: without(one.params, of[kind](one.type)) };
		});
	told.effects = list(clip.effects, "effect");
	told.masks = list(clip.masks, "mask");
	told.moves = {};
	for (const [path, lane] of Object.entries(clip.animations ?? {})) {
		const plain = path.split(".").map((part) => names.get(part) ?? part).join(".");
		told.moves[plain] = { ...lane, keys: (lane.keys ?? []).map((key, i, keys) => keyOf(key, i === keys.length - 1)) };
		if (lane.rule) told.moves[plain].rule = pointed(lane.rule, point);
		if (!lane.keys?.length) delete told.moves[plain].keys;
		if (!Object.keys(told.moves[plain]).length) delete told.moves[plain];
	}
	told.transitionOf = point(clip.transitionOf);
	told.transitionFrom = point(clip.transitionFrom);
	told.captionOf = point(clip.captionOf);
	if (clip.attachTo) told.attachTo = pointed(clip.attachTo, point);
	if (clip.sceneId) {
		const inner = project.scenes.find((s) => s.id === clip.sceneId);
		told.inside = inner ? { name: inner.name, tracks: tracksOf(project, inner, depth + 1) } : "no such scene";
	}
	return told;
}

/** The curve after the last key is never played. */
function keyOf({ id, ...key }, last) {
	const told = { ...key };
	if (last) for (const name of ["segmentToNext", "rightHandle"]) delete told[name];
	if (told.tangentMode === "flat" || told.tangentMode === undefined) delete told.tangentMode;
	if (told.segmentToNext === "linear") delete told.segmentToNext;
	return told;
}

/** Ids of clips inside a value, wherever they are, as places. */
function pointed(value, point) {
	if (typeof value === "string") {
		const place = point(value);
		return place === "a clip that is not there" ? value : place;
	}
	if (Array.isArray(value)) return value.map((one) => pointed(one, point));
	if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([key, one]) => [key, pointed(one, point)]));
	return value;
}

/** Where two meanings differ: `{ at, old, now }`, with `at` a path a person can read. */
export function differences(old, now, at = "", found = []) {
	if (Array.isArray(old) && Array.isArray(now) && old.some((x) => x?.start !== undefined || x?.clips)) {
		for (const [a, b, name] of pairs(old, now)) {
			if (a && b) differences(a, b, `${at}/${name}`, found);
			else found.push({ at: `${at}/${name}`, old: a && brief(a), now: b && brief(b) });
		}
		return found;
	}
	if (old && now && typeof old === "object" && typeof now === "object" && Array.isArray(old) === Array.isArray(now)) {
		for (const key of new Set([...Object.keys(old), ...Object.keys(now)])) differences(old[key], now[key], `${at}/${key}`, found);
		return found;
	}
	if (!same(old, now)) found.push({ at, old, now });
	return found;
}

/** Tracks go by their place, clips by their start: a clip that is missing is one difference, not one for each after it. */
function pairs(old, now) {
	const list = [];
	if ([...old, ...now].some((x) => x?.clips)) {
		for (const place of ["over", "main", "sound"]) {
			const [a, b] = [old, now].map((all) => all.filter((t) => t.place === place));
			for (let i = 0; i < Math.max(a.length, b.length); i += 1) list.push([a[i], b[i], place === "main" ? place : `${place} ${i + 1}`]);
		}
		return list;
	}
	const name = (clip) => `${seconds(clip.start)} s "${clip.name}"`;
	if (old.length === now.length) return old.map((a, i) => [a, now[i], name(a)]);
	const left = [...now];
	for (const a of old) {
		const i = left.findIndex((b) => b.start === a.start);
		list.push([a, i < 0 ? undefined : left.splice(i, 1)[0], name(a)]);
	}
	return [...list, ...left.map((b) => [undefined, b, name(b)])];
}

const brief = (x) => (x.clips ? `the track "${x.name}" (${x.clips.length} clips)` : `${x.type} "${x.name}" ${seconds(x.start)}-${seconds(x.start + x.duration)}`);
