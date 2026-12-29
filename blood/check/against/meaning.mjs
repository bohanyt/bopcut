// What a project means, without what may differ between two editors that did the same: ids, the order of names,
// dates, and settings that are written out though they are as nobody set them. A clip that is pointed at is
// named by its track and its start instead of its id.
import { readFileSync } from "node:fs";

/** The settings nobody set, by what they belong to: `text`, `effect blur`, `mask box`, … (picture/defaults.blood). */
const usual = (() => {
	const lists = {};
	const page = readFileSync(new URL("../../picture/defaults.blood", import.meta.url), "utf8").replaceAll("\r", "");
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
/** The effects of a sound as they are when nobody set them (the tables of docs/agent/audio.md). */
const THROUGH = {
	eqLowCut: false, eqLowCutHz: 80, eqLowCutSlope: "12", eqLowHz: 100, eqLowDb: 0, eqMid1Hz: 300, eqMid2Hz: 1000, eqMid3Hz: 3500, eqMid1Db: 0, eqMid2Db: 0, eqMid3Db: 0, eqMid1Q: 1, eqMid2Q: 1, eqMid3Q: 1,
	eqHighHz: 8000, eqHighDb: 0, eqHighCut: false, eqHighCutHz: 16000, eqHighCutSlope: "12", eqBypass: false,
	compOn: false, compStyle: "clean", compAll: false, compThreshold: -18, compRatio: 4, compAttack: 10, compRelease: 150, compKnee: 6, compMakeup: 0, compAutoMakeup: false,
	satOn: false, satStyle: "tape", satDrive: 6, satTone: 0, satMix: 100, satOutput: 0,
	revOn: false, revType: "room", revMix: 25, revDecay: 1, revSize: 50, revTone: 0, revPreDelay: 10,
	gateOn: false, gateThreshold: -45, gateReduction: -24, gateAttack: 1, gateHold: 60, gateRelease: 150,
	deessOn: false, deessFrequency: 6000, deessThreshold: -30, deessAmount: 6,
	limitOn: false, limitCeiling: -1, limitRelease: 50,
	audioEffect: "none", audioEffectAmount: 50, audioEffectOff: false,
};
const HEARD = { volume: 0, fadeIn: 0, fadeOut: 0, muted: false, pitch: 0, ...THROUGH };
/** Each effect of the order, `audioChain`, with whether a sound goes through it. */
const CHAIN = {
	gate: (p) => p.gateOn, eq: (p) => Object.keys(p).some((key) => key.startsWith("eq")), comp: (p) => p.compOn, sat: (p) => p.satOn,
	deess: (p) => p.deessOn, fx: (p) => p.audioEffect && !p.audioEffectOff, rev: (p) => p.revOn, limit: (p) => p.limitOn,
};
/** The settings of a sound; its order only of what it goes through, the rest where it usually is (docs/agent/audio.md). */
function heard(params) {
	const { audioChain, ...told } = params;
	const order = (audioChain ?? "").split(",").filter(Boolean);
	for (const [i, name] of Object.keys(CHAIN).entries())
		if (!order.includes(name)) order.splice(1 + Math.max(-1, ...Object.keys(CHAIN).slice(0, i).map((one) => order.indexOf(one))), 0, name);
	const through = order.filter((name) => CHAIN[name](told));
	if (through.length > 1) told.through = through.join(", ");
	return told;
}
const BOX = ["rectangle", "ellipse", "heart", "diamond", "star"];
const of = {
	clip: (clip) => ({
		...SEEN,
		...HEARD,
		...(clip.type === "text" && usual.text),
		...(clip.type === "image" && usual.model),
		...(clip.type === "effect" && usual[`effect ${clip.effectType}`]),
		...(clip.type === "graphic" && usual[`graphic ${clip.definitionId}`]),
	}),
	effect: (type) => usual[`effect ${type}`] ?? {},
	mask: (type) => usual[`mask ${BOX.includes(type) ? "box" : type}`] ?? {},
};

const same = (a, b) => (typeof a === "number" && typeof b === "number" ? Math.abs(a - b) <= 1e-6 * Math.max(1, Math.abs(a)) : a === b);
const without = (params = {}, rest) => Object.fromEntries(Object.entries(params).filter(([key, value]) => !(key in rest && same(value, rest[key]))));

/** Fields that are told in another way below, or that mean nothing for the picture and the sound. */
const TOLD = new Set(["id", "agentId", "type", "startTime", "params", "effects", "masks", "animations", "elements", "transitionOf", "transitionFrom", "captionOf", "attachedTo", "sceneId", "angle", "humanFields", "human"]);

export function meaning(project) {
	const scene = project.scenes.find((s) => s.isMain) ?? project.scenes[0];
	const { fps, canvasSize, background, audioTracks } = project.settings;
	const cuts = project.scenes.filter((s) => s !== scene && s.kind !== "compound");
	return {
		fps, canvasSize, background, audioTracks, tracks: tracksOf(project, scene, 0), notes: notesOf(scene),
		// By their names: another order of the same cuts is not seen in one of them.
		...(cuts.length && { cuts: Object.fromEntries(cuts.map((s) => [s.name, { canvasSize: s.canvasSize ?? canvasSize, tracks: tracksOf(project, s, 0), notes: notesOf(s) }])) }),
	};
}

/** Notes by their time. When they were written is not compared. */
function notesOf(scene) {
	if (!scene.bookmarks?.length) return undefined;
	const { point } = places(scene);
	return [...scene.bookmarks]
		.sort((a, b) => a.time - b.time || String(a.note).localeCompare(String(b.note)))
		.map(({ id, createdAt, updatedAt, ...note }) => JSON.parse(JSON.stringify(pointed(note, point)), (key, value) => (["id", "createdAt", "updatedAt", "at"].includes(key) && typeof value === "string" ? undefined : Array.isArray(value) && !value.length ? undefined : value === false || value === null ? undefined : value)));
}

/** The tracks of a scene from the top, and how a clip in it is called instead of by its id. */
function places(scene) {
	const rows = [...scene.tracks.overlay.map((t, i) => [`over ${i + 1}`, t]), ["main", scene.tracks.main], ...scene.tracks.audio.map((t, i) => [`sound ${i + 1}`, t])];
	const where = new Map();
	for (const [place, track] of rows) for (const clip of track.elements) where.set(clip.id, `${place} at ${seconds(clip.startTime)}`);
	return { rows, point: (id) => (id === undefined || id === null ? undefined : (where.get(id) ?? "a clip that is not there")) };
}

function tracksOf(project, scene, depth) {
	if (!scene || depth > 8) return null;
	const { rows, point } = places(scene);
	// A track without clips says nothing, and only the first editor's tidying decides whether it stays.
	return rows
		.filter(([place, track]) => place === "main" || track.elements.length)
		.map(([place, track]) => ({
			// The main track is called by either of two names, which stand for each other (docs/agent/workspace.md).
			place: place.split(" ")[0], ...(place !== "main" && { name: track.name }), type: track.type, muted: !!track.muted, hidden: !!track.hidden, locked: !!track.locked,
			...(track.audioFx && { audioFx: heard(without(track.audioFx.params ?? track.audioFx, THROUGH)) }),
			clips: [...track.elements].sort((a, b) => a.startTime - b.startTime).map((clip) => clipOf(project, clip, point, depth)),
		}));
}

export const seconds = (ticks) => Math.round((ticks / 120000) * 1e4) / 1e4;

function clipOf(project, clip, point, depth) {
	const told = { type: clip.type, start: clip.startTime };
	for (const [name, value] of Object.entries(clip)) if (!TOLD.has(name) && value !== null && value !== false && value !== undefined) told[name] = value;
	if (clip.type === "video") told.isSourceAudioEnabled = clip.isSourceAudioEnabled !== false;
	if (clip.retime) {
		// `mediaEnd` says where the clip was to end when no whole frame ends there: the first editor has no such field.
		const { mediaEnd, ...retime } = clip.retime;
		told.retime = { ...retime, maintainPitch: !!retime.maintainPitch };
		if (told.retime.rate === 1 && !told.retime.points) delete told.retime;
	}
	if (clip.attachedTo) {
		const { rest, to, ...more } = clip.attachedTo;
		told.attachedTo = { ...more, to: pointed(to, point), rest: { z: 0, rotateX: 0, rotateY: 0, ...rest } };
	}
	if (clip.caption) told.caption = { ...clip.caption, approximate: !!clip.caption.approximate };
	told.params = heard(without(clip.params, of.clip(clip)));
	// The length of an animation there is not.
	for (const side of ["in", "out"]) if ((clip.params?.[`animation.${side}`] ?? "none") === "none") delete told.params[`animation.${side}Duration`];
	const names = new Map();
	const list = (items, kind) =>
		(items ?? []).map((one, i) => {
			names.set(one.id, `${one.type} ${i + 1}`);
			return { type: one.type, ...(one.enabled === false && { off: true }), ...(one.mode && one.mode !== "add" && { mode: one.mode }), params: without(one.params, of[kind](one.type)) };
		});
	// A green screen works first, wherever it is in the list (docs/agent/drafts.md).
	const effects = clip.effects ?? [];
	told.effects = list([...effects.filter((e) => e.type === "green-screen"), ...effects.filter((e) => e.type !== "green-screen")], "effect");
	told.masks = list(clip.masks, "mask");
	told.moves = {};
	for (const [path, lane] of Object.entries(clip.animations ?? {})) {
		const plain = path.split(".").map((part) => names.get(part) ?? part).join(".");
		// A color has a lane for each of its parts.
		const parts = lane.keys || lane.rule ? [["", lane]] : Object.entries(lane).filter(([, one]) => one && typeof one === "object");
		for (const [part, one] of parts) {
			const now = {};
			if (one.keys?.length) now.keys = one.keys.map((key, i, keys) => keyOf(key, i === keys.length - 1));
			if (one.rule) now.rule = pointed(one.rule, point);
			if (Object.keys(now).length) told.moves[part ? `${plain}.${part}` : plain] = now;
		}
	}
	told.transitionOf = point(clip.transitionOf);
	told.transitionFrom = point(clip.transitionFrom);
	told.captionOf = point(clip.captionOf);
	if (clip.sceneId) {
		const inner = project.scenes.find((s) => s.id === clip.sceneId);
		// A camera goes by its number.
		if (clip.angle !== undefined) told.angle = (inner?.multicam?.angles.indexOf(clip.angle) ?? -1) + 1 || "no such camera";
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
	if (old?.moves && now?.moves) {
		const { moves: a, ...before } = old;
		const { moves: b, ...after } = now;
		const mine = [];
		differences(before, after, at, mine);
		for (const one of mine) {
			// What a setting is without its keyframes is not seen while it has some.
			const path = one.at.slice(at.length).replace("/params/", "");
			if (a[path]?.keys && b[path]?.keys) one.under = true;
			found.push(one);
		}
		for (const path of new Set([...Object.keys(a), ...Object.keys(b)])) {
			const keys = [];
			differences(a[path]?.keys, b[path]?.keys, `${at}/moves/${path}/keys`, keys);
			differences(a[path]?.rule, b[path]?.rule, `${at}/moves/${path}/rule`, found);
			if (keys.length && a[path]?.keys && b[path]?.keys && playsSame(a[path].keys, b[path].keys, old.duration))
				found.push({ at: `${at}/moves/${path}/keys`, old: `${a[path].keys.length} keys`, now: `${b[path].keys.length} keys`, plays: true });
			else found.push(...keys);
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

/** The value at a moment of the clip, in ticks. */
function valueAt(keys, time) {
	const i = keys.findLastIndex((key) => key.time <= time);
	if (i < 0) return keys[0].value;
	const [a, b] = [keys[i], keys[i + 1]];
	if (!b || a.segmentToNext === "step" || typeof a.value !== "number") return a.value;
	const [span, change] = [b.time - a.time, b.value - a.value];
	if (a.segmentToNext !== "bezier") return a.value + (change * (time - a.time)) / span;
	const [right, left] = [a.rightHandle ?? { dt: span / 3, dv: change / 3 }, b.leftHandle ?? { dt: -span / 3, dv: -change / 3 }];
	const on = (u, p1, p2, end) => 3 * u * (1 - u) ** 2 * p1 + 3 * u * u * (1 - u) * p2 + u ** 3 * end;
	let [low, high] = [0, 1];
	for (let n = 0; n < 40; n += 1) {
		const middle = (low + high) / 2;
		if (on(middle, right.dt, span + left.dt, span) < time - a.time) low = middle;
		else high = middle;
	}
	return a.value + on(low, right.dv, change + left.dv, change);
}

/** Whether two lists of keyframes give the same values on every sixtieth of a second of the clip. */
export function playsSame(old, now, duration) {
	const times = Array.from({ length: Math.floor(duration / 2000) }, (_, i) => i * 2000);
	const values = times.map((time) => [valueAt(old, time), valueAt(now, time)]);
	if (values.some(([a, b]) => typeof a !== "number" || typeof b !== "number")) return values.every(([a, b]) => a === b);
	const seen = values.map(([a]) => a);
	const near = Math.max(1e-4, (Math.max(...seen) - Math.min(...seen)) / 200);
	return values.every(([a, b]) => Math.abs(a - b) <= near);
}
