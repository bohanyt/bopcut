// What was changed on an animation after make_animation placed it (a clip dragged, a joint turned, a word of a caption
// put right) is done again when it is made again. Next to the project stands how it was made; what differs from that now
// was changed since. Where the new version moves the same joint in another way, the change goes on top of the new movement.
import { promises as fs } from "node:fs";
import path from "node:path";
import { promisify } from "node:util";
import { gunzip, gzip } from "node:zlib";
import { isLeafChannelData } from "@/animation/channel-data";
import { getNormalizedCubicBezierForScalarSegment } from "@/animation/curve-bridge";
import { getNormalizedScalarValueAtTime, normalizeScalarChannel } from "@/animation/interpolation";
import type { PropertyRule, ScalarAnimationChannel, ScalarAnimationKey } from "@/animation/types";
import type { Attachment } from "@/attach/follow";
import { atomicWrite, projectDir } from "@/services/storage/server/files";
import type { SceneTracks, TScene } from "@/timeline";
import { TICKS_PER_SECOND } from "@/wasm";
import type { AgentElement, AgentKeyframe } from "../elements";

type Key = { time: number; value: number | string | boolean } & Partial<ScalarAnimationKey>;
type Channel = { keys: Key[]; rule?: PropertyRule; follow?: unknown };
/** What a clip goes along with: other clips, or a point in their picture. */
type Goes = { with: string[]; point?: true };
/** A clip as the project stores it, with the name of its track. */
export type Clip = {
	id: string; agentId?: string; type: string; name: string; track: string; startTime: number; duration: number; trimStart: number;
	params: Record<string, unknown>; animations: Record<string, Channel>;
	mediaId?: string; sceneId?: string; definitionId?: string; caption?: { words: unknown[] }; retime?: unknown; hidden?: boolean;
	effects?: { id: string; type: string; params: Record<string, unknown>; enabled?: boolean }[]; masks?: { id: string; type: string; mode?: string; params: Record<string, unknown> }[];
	/** null: with nothing. Not there: from before this was kept. */
	goes?: Goes | null;
	/** The numbers here are where it was carried to by what it is attached to, not its own (see stage.ts). */
	carried?: true;
};
type Content = { clips: Clip[]; off: string[] };
/** An animation on the timeline: its own clips, and the content of its scenes by the id of each scene's clip. */
export type Made = { clips: Clip[]; scenes: Record<string, Content & { said: string }> };
type Op = Record<string, unknown>;

const FRAME = TICKS_PER_SECOND / 30;
const same = (a: unknown, b: unknown) => a === b || JSON.stringify(a) === JSON.stringify(b);
const seconds = (ticks: number) => ticks / TICKS_PER_SECOND;

/** What counts of a channel: not the ids of its keys. */
const slim = ({ keys, rule, follow }: Channel): Channel => ({
	keys: keys.map(({ time, value, segmentToNext, leftHandle, rightHandle }) => ({ time, value, ...(segmentToNext && segmentToNext !== "linear" && { segmentToNext }), ...(leftHandle && { leftHandle }), ...(rightHandle && { rightHandle }) })),
	...(rule && { rule }), ...(follow !== undefined && { follow }),
});

/** The clips of a timeline as they are compared here. */
export function contentOf(tracks: SceneTracks): Content {
	const all = [...tracks.overlay, tracks.main, ...tracks.audio];
	return {
		off: all.filter((track) => ("hidden" in track && track.hidden) || ("muted" in track && track.muted)).map(({ name }) => name),
		clips: all.flatMap((track) => track.elements.map((element): Clip => {
			const { id, agentId, type, name, startTime, duration, trimStart, params, animations, mediaId, sceneId, definitionId, caption, retime, hidden, effects, masks, attachedTo } = element as unknown as Clip & { animations?: object; attachedTo?: Attachment };
			return {
				id, agentId, type, name, track: track.name, startTime, duration, trimStart, params: params ?? {}, mediaId, sceneId, definitionId, caption, retime, ...(hidden && { hidden }), ...(effects?.length && { effects }), ...(masks?.length && { masks }),
				goes: attachedTo ? { with: [...attachedTo.to], ...(attachedTo.offset && { point: true as const }) } : null,
				animations: Object.fromEntries(Object.entries(animations ?? {}).flatMap(([key, channel]) => (isLeafChannelData(channel as never) && (channel as Channel).keys.length ? [[key, slim(channel as Channel)]] : []))),
			};
		})),
	};
}

/** The clips `mine` picks on the root timeline, and what is in those that are scenes. `said`: the words of a scene, by the agentId of its clip. */
export function readMade({ root, scenes, mine, said = {} }: { root: TScene; scenes: readonly TScene[]; mine: (clip: Clip) => boolean; said?: Record<string, string> }): Made {
	const clips = contentOf(root.tracks).clips.filter(mine);
	return { clips, scenes: Object.fromEntries(clips.flatMap((clip) => {
		const scene = clip.sceneId && scenes.find(({ id }) => id === clip.sceneId);
		return scene ? [[clip.id, { ...contentOf(scene.tracks), said: said[clip.agentId ?? ""] ?? "" }]] : [];
	})) };
}

const fileOf = (projectId: string, id: string) => path.join(projectDir(projectId), "animations", `${id}.json.gz`);

/** How the animation was made last time; null when that is not known. */
export async function madeBefore(projectId: string, id: string): Promise<Made | null> {
	try {
		return JSON.parse((await promisify(gunzip)(await fs.readFile(fileOf(projectId, id)))).toString("utf8")) as Made;
	} catch { return null; }
}

export async function rememberMade(projectId: string, id: string, made: Made | null): Promise<void> {
	const file = fileOf(projectId, id);
	if (!made) return fs.rm(file, { force: true });
	await atomicWrite(file, await promisify(gzip)(JSON.stringify(made)));
}

/** A piece somebody cut off one of these clips: it has no agentId, and what it plays is that clip's. */
export const pieceOf = (made: Made, clip: Clip) => made.clips.some((whole) => !clip.agentId && clip.id !== whole.id && ((!!clip.sceneId && clip.sceneId === whole.sceneId) ||
	(!!clip.mediaId && clip.mediaId === whole.mediaId && clip.type === whole.type && clip.startTime >= whole.startTime - FRAME && clip.startTime + clip.duration <= whole.startTime + whole.duration + FRAME)));

/** Effects and masks have new ids in the new version: their keyframes name them by type. */
export function byType(clip: Clip, key: string): string {
	const [, kind, id, rest] = /^(effects|masks)\.([^.]+)\.(.+)$/.exec(key) ?? [];
	const type = kind && clip[kind as "effects" | "masks"]?.find((each) => each.id === id)?.type;
	return type ? `${kind}.${type}.${rest}` : key;
}

/** The keys of a channel as a draft takes them. */
export function agentKeys(key: string, { keys }: Channel): AgentKeyframe[] {
	return keys.map((from, i) => {
		const to = keys[i + 1], curve = from.segmentToNext === "bezier" && to ? getNormalizedCubicBezierForScalarSegment({ leftKey: from as ScalarAnimationKey, rightKey: to as ScalarAnimationKey }) : null;
		return { path: key, time: seconds(from.time), value: from.value as number, ...(from.segmentToNext === "step" && { interpolation: "hold" as const }), ...(curve && { easing: curve.map((n) => Math.round(n * 1e4) / 1e4) as [number, number, number, number] }) };
	});
}

/** A number of a clip over time: its keyframes, or the one it stands on. */
function reader(clip: Clip, key: string): (time: number) => number {
	const own = clip.params[key], rest = typeof own === "number" ? own : /scale/i.test(key) ? 1 : 0, keys = clip.animations[key]?.keys;
	if (!keys?.length) return () => rest;
	const channel = normalizeScalarChannel({ channel: { keys } as unknown as ScalarAnimationChannel });
	return (time) => getNormalizedScalarValueAtTime({ channel, time, fallbackValue: rest });
}

/** The keyframes of `next` with what changed from `made` to `now`, and from when to when that is. */
function changed(key: string, made: Clip, now: Clip, next: Clip): { keys: AgentKeyframe[]; from: number; to: number } {
	const [was, theirs, fresh] = [made, now, next].map(({ animations }) => animations[key]);
	const frames = Array.from({ length: Math.floor(next.duration / FRAME) + 1 }, (_, i) => i * FRAME);
	const numbers = [was, theirs, fresh].every((channel) => !channel || channel.keys.every(({ value }) => typeof value === "number"));
	const held = (clip: Clip, time: number) => clip.animations[key]?.keys.findLast((each) => each.time <= time)?.value ?? clip.params[key] ?? clip.animations[key]?.keys[0].value;
	const [before, after, base] = [made, now, next].map((clip) => (numbers ? reader(clip, key) : (time: number) => held(clip, time))) as ((time: number) => number)[];
	const moved = frames.filter((time) => (numbers ? Math.abs(after(time) - before(time)) > 1e-3 : after(time) !== before(time)));
	const span = { from: moved[0] ?? 0, to: moved.at(-1) ?? 0 };
	if (same(was?.keys, fresh?.keys)) {
		const keys = theirs ? agentKeys(key, theirs) : [];
		// Between the first and the last key given, the ones there go; so what is given reaches as far as those.
		for (const end of fresh ? [fresh.keys[0], fresh.keys[fresh.keys.length - 1]] : []) {
			const time = seconds(end.time);
			if (!keys.length || time < keys[0].time || time > keys[keys.length - 1].time) keys.push({ path: key, time, value: after(end.time), ...(!numbers && { interpolation: "hold" }) });
			keys.sort((a, b) => a.time - b.time);
		}
		return { keys, ...span };
	}
	const old = fresh?.keys ?? [], spans: [number, number][] = [];
	for (const time of moved) {
		const from = old.findLast((each) => each.time <= time - FRAME)?.time ?? Math.max(0, time - FRAME), to = old.find((each) => each.time >= time + FRAME)?.time ?? Math.min(next.duration, time + FRAME), last = spans.at(-1);
		if (last && from <= last[1]) last[1] = Math.max(last[1], to); else spans.push([from, to]);
	}
	const inside = (time: number) => spans.some(([from, to]) => time >= from && time <= to), changes = new Set(moved);
	const times = [...new Set([...frames, ...old.map(({ time }) => time), ...spans.flat()])].filter(inside).sort((a, b) => a - b);
	const value = (time: number) => (numbers ? Math.round((base(time) + after(time) - before(time)) * 1e4) / 1e4 : changes.has(time) ? after(time) : base(time));
	const kept = fresh ? agentKeys(key, fresh).filter((_, i) => !inside(old[i].time)) : [];
	return { keys: [...kept, ...times.map((time) => ({ path: key, time: seconds(time), value: value(time), ...(!numbers && { interpolation: "hold" as const }) }))].sort((a, b) => a.time - b.time), ...span };
}

/** What a person calls the property: the joint, or its last word. */
const spoken = (key: string) => /^part\.([^.]+)/.exec(key)?.[1] ?? key.replace(/^transform\./, "").replace(/([XYZ])$/, "").replace(/^(position|scale|rotate).*$/, "$1");

/** The op that does to `next` what was done to `made`, and what it is about; null when nothing was. */
function redo(made: Clip, now: Clip, next: Clip): { op: Op; about: string[]; from?: number; to?: number; lost: string[] } | null {
	const op: Op = {}, about = new Set<string>(), lost: string[] = [], params: Record<string, unknown> = {}, rules: Record<string, unknown> = {}, keyframes: AgentKeyframe[] = [];
	const caption = made.type === "text" && !!made.caption, text = caption && now.params.content !== made.params.content;
	for (const key of new Set([...Object.keys(made.params), ...Object.keys(now.params)])) {
		const was = made.params[key], theirs = now.params[key], fresh = next.params[key];
		if (same(was, theirs) || theirs === undefined || (caption && key === "content")) continue;
		params[key] = [was, theirs, fresh].every((value) => typeof value === "number") ? (fresh as number) + (theirs as number) - (was as number) : theirs;
		about.add(spoken(key));
	}
	if (text || (caption && !same(made.caption, now.caption))) { op.caption = { text: now.params.content, words: now.caption?.words }; about.add("words"); }
	const [effects, masks] = (["effects", "masks"] as const).map((kind) => { const bare = (clip: Clip) => clip[kind]?.map(({ id: _, ...each }) => each); return same(bare(made), bare(now)) ? undefined : bare(now) ?? []; });
	if (effects) { Object.assign(op, { effects, effectsMode: "replace" }); about.add("effects"); }
	if (masks) { op.masks = masks; about.add("masks"); }
	let from = Number.POSITIVE_INFINITY, to = Number.NEGATIVE_INFINITY;
	for (const key of new Set([...Object.keys(made.animations), ...Object.keys(now.animations)])) {
		const was = made.animations[key], theirs = now.animations[key];
		if (same(was, theirs)) continue;
		if (theirs?.follow || was?.follow) { lost.push(`${spoken(key)}, which followed another clip`); continue; }
		about.add(spoken(key));
		if (!same(was?.rule, theirs?.rule)) rules[byType(now, key)] = theirs?.rule ?? null;
		if (same(was?.keys, theirs?.keys)) continue;
		const keys = changed(key, made, now, next);
		keyframes.push(...keys.keys.map((each) => ({ ...each, path: byType(now, key) })));
		from = Math.min(from, keys.from); to = Math.max(to, keys.to);
	}
	if (made.name !== now.name) { op.name = now.name; about.add("name"); }
	if (made.mediaId !== now.mediaId) lost.push("its other file");
	if (!same(made.retime, now.retime)) lost.push("its speed");
	if (!!made.hidden !== !!now.hidden) lost.push(now.hidden ? "that it was hidden" : "that it was shown");
	if (made.goes !== undefined && now.goes !== undefined && !same(made.goes, now.goes)) lost.push(now.goes ? "what it was attached to" : "that it was let go");
	if (Object.keys(params).length) op.params = params;
	if (Object.keys(rules).length) op.rules = rules;
	if (keyframes.length) Object.assign(op, { keyframes, keyframesMode: "window" });
	return Object.keys(op).length || lost.length ? { op, about: [...about], lost, ...(to >= from && { from, to }) } : null;
}

/** A clip somebody put into a scene, as a draft adds it; null for what a draft cannot add. */
function added(clip: Clip): AgentElement | null {
	const { content, ...params } = clip.params, bare = { params: params as AgentElement["params"], name: clip.name, start: seconds(clip.startTime), duration: seconds(clip.duration) };
	const source = clip.type === "text" && !clip.caption ? { text: String(content ?? "") } : clip.type === "graphic" && clip.definitionId ? { graphic: { definitionId: clip.definitionId } } : clip.mediaId && !clip.retime ? { mediaId: clip.mediaId, trimStart: seconds(clip.trimStart) } : null;
	if (!source || Object.values(clip.animations).some(({ follow }) => follow)) return null;
	const rules = Object.entries(clip.animations).flatMap(([key, { rule }]) => (rule ? [[byType(clip, key), rule]] : []));
	return {
		...bare, ...source, keyframes: Object.entries(clip.animations).flatMap(([key, channel]) => agentKeys(byType(clip, key), channel)), ...(rules.length && { rules: Object.fromEntries(rules) }),
		...(clip.effects && { effects: clip.effects.map(({ id: _, ...effect }) => effect) }), ...(clip.masks && { masks: clip.masks.map(({ id: _, ...mask }) => mask) as AgentElement["masks"] }),
	};
}

/** The clip of the new version that is this one: the same part of the scene; a caption, the same words; a shot, the same kind. */
function pairs(made: readonly Clip[], next: readonly Clip[]): Map<Clip, Clip> {
	const keysOf = (clips: readonly Clip[]) => {
		const seen = new Map<string, number>();
		return clips.map((clip) => {
			const part = (clip.agentId ?? "").replace(/^.*-scene-\d+-/, ""), key = clip.caption ? `caption ${String(clip.params.content)}` : /^camera-/.test(part) ? `${part} ${clip.name}` : part, nth = seen.get(key) ?? 0;
			seen.set(key, nth + 1);
			return `${key} #${nth}`;
		});
	};
	const fresh = new Map(keysOf(next).map((key, i) => [key, next[i]]));
	return new Map(keysOf(made).flatMap((key, i) => { const clip = fresh.get(key); return clip ? [[made[i], clip]] : []; }));
}

const timed = ({ startTime, duration, trimStart }: Clip) => ({ startTime, duration, trimStart });

/**
 * The draft that does to `next` (the new version, as it was placed) what was done to `made` until it was as in `now`;
 * what it keeps and what it cannot, in words. `now`: every clip of the root timeline, and the scenes of `made`.
 */
export function redoEdits({ made, now, next }: { made: Made; now: Made; next: Made }): { ops: Op[]; kept: string[]; lost: string[] } {
	const ops: Op[] = [], kept: string[] = [], lost: string[] = [];
	const at = (ticks: number) => (Math.round(seconds(ticks) * 10) / 10).toFixed(1);
	const content = (was: readonly Clip[], is: readonly Clip[], fresh: readonly Clip[], where: string, start: number, timing: (clip: Clip) => boolean) => {
		const pair = pairs(was, fresh), present = new Map(is.map((clip) => [clip.id, clip])), moves: { op: Op; grows: boolean; label: string }[] = [];
		const retimed = new Set(was.filter((clip) => { const theirs = present.get(clip.id); return theirs && !same(timed(clip), timed(theirs)); }));
		for (const clip of was) {
			const theirs = present.get(clip.id), target = pair.get(clip), label = `${where}${clip.caption ? `caption "${clip.name}"` : clip.name}`;
			if (!theirs) {
				if (target && timing(clip)) { ops.push({ op: "delete", match: { agentId: target.agentId } }); kept.push(`${label}: deleted`); } else if (target) lost.push(`${label}: it had been deleted`);
				continue;
			}
			const change = target ? redo(clip, theirs, target) : redo(clip, theirs, clip);
			if (!target) { if (change || retimed.has(clip)) lost.push(`${label}: ${[...(change?.about ?? []), ...(change?.lost ?? []), ...(retimed.has(clip) ? ["timing"] : [])].join(", ")} (the new version has no such clip)`); continue; }
			if (change && Object.keys(change.op).length) {
				ops.push({ op: "set", match: { agentId: target.agentId }, ...change.op });
				kept.push(`${label}: ${change.about.join(", ")}${change.from === undefined ? "" : ` at ${at(start + change.from)}–${at(start + change.to!)} s`}`);
			}
			for (const each of change?.lost ?? []) lost.push(`${label}: ${each}`);
			if (!retimed.has(clip)) continue;
			// A cut that was moved is still right only where the new version cuts as the old one did.
			const track = was.filter((each) => each.track === clip.track);
			if (!timing(clip) || !track.every((each) => { const other = pair.get(each); return other && same(timed(each), timed(other)); })) { lost.push(`${label}: timing`); continue; }
			moves.push({ op: { op: "set", match: { agentId: target.agentId }, start: seconds(theirs.startTime), duration: seconds(theirs.duration), ...(theirs.trimStart !== clip.trimStart && { trimStart: seconds(theirs.trimStart) }) }, grows: theirs.startTime < clip.startTime || theirs.startTime + theirs.duration > clip.startTime + clip.duration, label });
		}
		// The clip that gets shorter first, as the other one takes its room.
		for (const { op, label } of moves.sort((a, b) => Number(a.grows) - Number(b.grows))) { ops.push(op); kept.push(`${label}: timing`); }
	};

	const present = new Map(now.clips.map((clip) => [clip.id, clip]));
	// Captions lie free above the scenes. When a scene or the voice starts and ends is the description's.
	content(made.clips, now.clips, next.clips, "", 0, (clip) => !!clip.caption);

	const scenes = made.clips.filter((clip) => made.scenes[clip.id]), fresh = next.clips.filter((clip) => next.scenes[clip.id]), taken = new Set<Clip>();
	const place = ({ name }: Clip) => name.replace(/^\d+ /, "");
	const matched = new Map<Clip, Clip>();
	const match = (fits: (was: Clip, is: Clip) => boolean) => { for (const was of scenes) { const is = matched.has(was) ? undefined : fresh.find((clip) => !taken.has(clip) && place(clip) === place(was) && fits(was, clip)); if (is) { matched.set(was, is); taken.add(is); } } };
	// The same words said in the same place; else the same number.
	match((was, is) => !!made.scenes[was.id].said && made.scenes[was.id].said === next.scenes[is.id].said);
	match((was, is) => was.agentId === is.agentId);
	for (const was of scenes) {
		const theirs = now.scenes[was.id], is = matched.get(was), before = made.scenes[was.id], label = `scene ${was.name}`;
		if (!theirs || !present.has(was.id)) continue;
		const extra = theirs.clips.filter((clip) => !before.clips.some(({ id }) => id === clip.id));
		if (!is) {
			if (extra.length || !same(before.clips, theirs.clips)) lost.push(`${label}: everything changed in it (the new version has no such scene)`);
			continue;
		}
		content(before.clips, theirs.clips, next.scenes[is.id].clips, `${label}, `, is.startTime, () => true);
		const pair = pairs(before.clips, next.scenes[is.id].clips), paired = new Map([...pair].map(([old, fresh]) => [old.id, fresh]));
		for (const clip of extra) {
			const element = added(clip);
			if (!element) { lost.push(`${label}: ${clip.name}, which was added`); continue; }
			// What it was attached to is in the new version under the same name; the moment it was attached at is not known.
			const holder = clip.goes?.with.length === 1 && !clip.goes.point ? paired.get(clip.goes.with[0]) : undefined;
			ops.push({ op: "add", element: { ...element, ...(holder?.agentId && { attachTo: holder.agentId }) }, track: { name: clip.track, compound: { agentId: is.agentId } } });
			kept.push(`${label}: ${clip.name}, which was added${holder?.agentId ? ` and goes with ${holder.name}` : ""}`);
			if (clip.goes && !holder?.agentId) lost.push(`${label}: what ${clip.name} was attached to`);
			if (clip.hidden) lost.push(`${label}: that ${clip.name} was hidden`);
		}
		for (const track of theirs.off.filter((name) => !before.off.includes(name))) lost.push(`${label}: that its track ${track} was turned off`);
	}
	return { ops, kept, lost };
}
