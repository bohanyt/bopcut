// Short answers for MCP clients (#1979): a small model reads a timeline of many clips, or the result of a draft of
// many ops, in a few kilobytes. `detail: "full"` keeps the whole answer, and the CLI always gives it.
import { getBuiltInElementParams } from "@/params/registry";
import { readAudioChain } from "@/media/audio-chain";
import { heldLine } from "./held-field";
import type { ElementType } from "@/timeline";

type Clip = Record<string, any> & { id: string; type: string; start: number; end: number };
type Lane = { name: string; id: string; type: string; group: string; hidden?: boolean; muted?: boolean; locked?: boolean; audioFx?: Record<string, unknown>; elements: Clip[] };
type Snapshot = Record<string, any> & { tracks?: Lane[]; compounds?: (Record<string, any> & { tracks: Lane[] })[] };

/** A run of so many clips that look alike is one line. */
const FOLD = 4;
const round = (value: number) => Math.round(value * 1000) / 1000;
const shown = (value: unknown): string => {
	if (typeof value === "number") return String(round(value));
	if (typeof value === "string") return JSON.stringify(value.length > 40 ? `${value.slice(0, 39)}…` : value);
	return JSON.stringify(value);
};

const defaults = new Map<string, Record<string, unknown>>();
function defaultsOf(type: string): Record<string, unknown> {
	let found = defaults.get(type);
	if (!found) {
		found = Object.fromEntries(getBuiltInElementParams({ type: type as ElementType }).map(({ key, default: value }) => [key, value]));
		defaults.set(type, found);
	}
	return found;
}

/** What a clip has that is not as a new one of its kind has it: its settings and the rest, without its place and name. */
function looks(clip: Clip): string[] {
	const base = defaultsOf(clip.type);
	const out = Object.entries(clip.params ?? {})
		.filter(([key, value]) => key !== "content" && !key.startsWith("held.") && value !== base[key] && value !== undefined && value !== null && value !== "")
		.map(([key, value]) => `${key}=${shown(value)}`);
	const held = heldLine(clip.params ?? {});
	if (held) out.push(`held: ${held}`);
	if (clip.hasKeyframes) out.push("keyframes");
	if (clip.rules) out.push(`moves by itself (${Object.keys(clip.rules).join(", ")})`);
	if (clip.effects?.length) out.push(`effects ${clip.effects.map(({ type, enabled }: { type: string; enabled?: boolean }) => (enabled === false ? `${type} (off)` : type)).join(", ")}`);
	if (clip.masks?.length) out.push(`masks ${clip.masks.map(({ type }: { type: string }) => type).join(", ")}`);
	if (clip.speed !== undefined) out.push(`speed ${shown(clip.speed)}`);
	if (clip.type === "video" && clip.sourceAudio === false) out.push("its sound off");
	if (clip.locked) out.push("locked");
	if (clip.humanFields?.length) out.push(`the person set ${clip.humanFields.join(", ")}`);
	return out;
}

const nameOf = (clip: Clip) => clip.agentId ?? clip.id;
const span = (from: number, to: number) => `${round(from)}–${round(to)} s`;

function clipLine(clip: Clip): string {
	const parts = [`- ${nameOf(clip)} ${clip.type} ${span(clip.start, clip.end)}`];
	if (clip.media) parts.push(`${shown(clip.media)}${clip.trimStart ? ` from ${round(clip.trimStart)} s` : ""}`);
	if (clip.type === "text" && typeof clip.params?.content === "string") parts.push(shown(clip.params.content));
	if (clip.graphic?.definitionId) parts.push(clip.icon?.name ? `icon ${clip.icon.name}` : clip.graphic.definitionId);
	if (clip.compound) parts.push(`${clip.compound.kind}${clip.compound.angle ? ` angle ${clip.compound.angle}` : ""} (${clip.compound.sceneId})`);
	if (clip.captionOf) parts.push(`caption of ${clip.captionOf}`);
	if (clip.transitionOf) parts.push(`transition into ${clip.transitionOf}`);
	if (clip.attachedTo) parts.push(`follows ${[].concat(clip.attachedTo.to ?? clip.attachedTo).join(", ")}`);
	if (clip.cutWarnings?.length) parts.push(`${clip.cutWarnings.length} cut through a word`);
	parts.push(...looks(clip));
	return parts.join(" · ");
}

/** Clips one after the other that only differ in place and words: captions of one style, pieces of one recording. */
function alike(a: Clip, b: Clip): boolean {
	const kind = (clip: Clip) => (clip.caption ? "caption" : clip.media ? `media ${clip.media}` : null);
	return kind(a) !== null && kind(a) === kind(b) && a.type === b.type && looks(a).join() === looks(b).join() && !a.transitionOf && !b.transitionOf;
}

function runLine(run: Clip[]): string {
	const [first] = run, last = run.at(-1)!;
	const what = first.caption ? "captions" : `pieces of ${shown(first.media)}`;
	const voices = [...new Set(run.map(({ captionOf }) => captionOf).filter(Boolean))];
	return [`- ${run.length} ${what} ${span(first.start, last.end)} (${nameOf(first)} … ${nameOf(last)})`, ...(voices.length ? [`of ${voices.join(", ")}`] : []), ...looks(first)].join(" · ");
}

const inRange = (clip: Clip, from: number, to: number) =>
	(clip.visible?.length ? clip.visible : [{ start: clip.start, end: clip.end }]).some(({ start, end }: { start: number; end: number }) => end > from && start < to);

function laneLines(lane: Lane, from: number, to: number, indent: string): string[] {
	const clips = lane.elements.filter((clip) => inRange(clip, from, to));
	const flags = [lane.type, lane.id, lane.hidden && "hidden", lane.muted && "muted", lane.locked && "locked", lane.audioFx && `effects ${readAudioChain(lane.audioFx).join("+")}`].filter(Boolean).join(", ");
	const lines = [`${indent}${shown(lane.name)} (${flags})${clips.length ? ":" : ": empty"}`];
	for (let i = 0; i < clips.length;) {
		let j = i + 1;
		while (j < clips.length && alike(clips[i], clips[j])) j++;
		if (j - i >= FOLD) lines.push(indent + runLine(clips.slice(i, j)));
		else for (const clip of clips.slice(i, j)) lines.push(indent + clipLine(clip));
		i = j;
	}
	return lines;
}

/** The status of a project in a few lines: one per clip, settings at their default left out, runs of alike clips folded. */
export function shortStatus(snapshot: Snapshot | null, { from = 0, to = Infinity }: { from?: number; to?: number } = {}): string {
	if (!snapshot) return "No snapshot of this project yet: open it in the editor.";
	const tracks = snapshot.tracks ?? [];
	const end = Math.max(0, ...tracks.flatMap(({ elements }) => elements.map(({ end }) => end)));
	const open = (snapshot.notes ?? []).filter((note: { resolved?: boolean }) => !note.resolved).length;
	const state = [snapshot.ready === false && "not ready", snapshot.missingMedia?.length && `${snapshot.missingMedia.length} media missing`, snapshot.saveError && `save failed: ${snapshot.saveError}`].filter(Boolean);
	const lines = [
		`${shown(snapshot.projectName ?? snapshot.projectId)} (${snapshot.projectId})${snapshot.sceneName ? ` · Mix ${shown(snapshot.sceneName)} (${snapshot.sceneId})` : ""} · ${snapshot.canvas?.width}x${snapshot.canvas?.height} · ${snapshot.fps ? round(snapshot.fps.numerator / snapshot.fps.denominator) : "?"} fps · ${round(end)} s${state.length ? ` · ${state.join(", ")}` : ""}`,
		`${snapshot.syncedAt ? `basedOn ${snapshot.syncedAt} · ` : ""}${open} open note${open === 1 ? "" : "s"} (get_notes)${snapshot.selection?.selected?.length ? ` · selected ${snapshot.selection.selected.map((clip: Clip) => nameOf(clip)).join(", ")}` : ""}${typeof snapshot.selection?.playhead === "number" ? ` · playhead ${round(snapshot.selection.playhead)} s` : ""}`,
		`Times in seconds; positions are pixels from the centre. ${from > 0 || to < Infinity ? `Only clips in ${span(from, Math.min(to, end))}. ` : ""}Tracks, top first:`,
	];
	for (const lane of tracks) lines.push(...laneLines(lane, from, to, ""));
	for (const compound of snapshot.compounds ?? []) {
		const at = (compound.instances ?? []).flatMap(({ visible }: { visible: { start: number; end: number }[] }) => visible).filter((place: { start: number; end: number }) => place.end > from && place.start < to);
		if (!at.length) continue;
		lines.push(`Inside ${shown(compound.name)} (${compound.kind ?? "compound"}, ${compound.sceneId}, at ${at.map(({ start, end }: { start: number; end: number }) => span(start, end)).join(", ")}), times from its start:`);
		for (const lane of compound.tracks) lines.push(...laneLines(lane, 0, Infinity, "  "));
	}
	lines.push('One clip in full: ids [its agentId or id]. Everything: detail "full".');
	return lines.join("\n");
}

/** The clips named (agentId or id) as the full snapshot has them. */
export function clipsNamed(snapshot: Snapshot | null, ids: readonly string[]): { found: Clip[]; missing: string[] } {
	const all = [...(snapshot?.tracks ?? []), ...(snapshot?.compounds ?? []).flatMap(({ tracks }) => tracks)].flatMap(({ elements }) => elements);
	const found = all.filter((clip) => ids.includes(clip.id) || ids.includes(clip.agentId));
	return { found, missing: ids.filter((id) => !found.some((clip) => clip.id === id || clip.agentId === id)) };
}

/**
 * A draft's result in short: how many ops, which failed and why, warnings, and the scenes it made. A small
 * draft keeps each op's result. Ops that nothing was wrong with, held back by another one, are only counted.
 */
export function shortDraftResult(result: Record<string, unknown>): Record<string, unknown> {
	const { results, staged: _staged, ...rest } = result;
	if (!Array.isArray(results)) return rest;
	const each = results as (Record<string, any> | null)[];
	const failed = each.flatMap((op, index) => (op?.ok || op?.skipped ? [] : [{ index, op: op?.op, ...(op?.match !== undefined && { match: op.match }), error: op?.error ?? "not applied" }]));
	const warnings = each.flatMap((op, index) => (op?.warnings?.length ? [{ index, op: op.op, warnings: op.warnings }] : []));
	const made = each.flatMap((op, index) => (op?.ok && typeof op.sceneId === "string" ? [{ index, op: op.op, sceneId: op.sceneId }] : []));
	// Where clips landed is what the agent would look for next.
	const placed = each.flatMap((op, index) => (op?.ok && op.placed ? [op.placed].flat().map((at: object) => ({ index, ...(op.agentId && { agentId: op.agentId }), ...at })) : []));
	const heldBack = each.filter((op) => !op?.ok && op?.skipped).length;
	return {
		...rest, ops: each.length, ok: each.length - failed.length - heldBack,
		...(failed.length && { failed }), ...(heldBack && { heldBack }), ...(warnings.length && { warnings }), ...(made.length && { made }),
		...(each.length <= 3 ? { results: each } : { ...(placed.length && { placed }), more: 'Each op\'s result: get_draft_result with detail "full".' }),
	};
}
