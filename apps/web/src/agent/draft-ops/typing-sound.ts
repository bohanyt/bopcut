// The typing-sound op: a click for each letter a typed text shows, as a sound under it, like the Animation tab's Add
// typing sound. The sound is made from the text as the draft leaves it: the editor runs the draft once to hear of the
// sounds it needs, makes their files, and runs it again with them (bridge-drafts).
import type { ParamValues } from "@/params";
import { type TextTyping, textTyping, typingLaid, typingSeconds, typingStart } from "@/sounds/text-typing";
import { mediaTimeToSeconds } from "@/wasm";
import type { AgentTrackRef, LoadedMedia } from "../elements";
import { type AgentMatch, addressOf, resolveMatch } from "../scene-graph";
import type { DraftContext, OpOf } from "./context";

/** `volume` in dB (default 0: about -10 dB at its loudest), `track` the sound track it goes on. */
export type TypingSoundOp = { op: "typing-sound"; match: AgentMatch; volume?: number; track?: AgentTrackRef; agent_id?: string };
/** What the editor knows of typing sounds: their name, and the file of one (why there is none, as a message). */
export type TypingSounds = { nameOf: (text: string) => string; mediaOf: (typing: TextTyping, name: string) => LoadedMedia | string };

export function typingSoundOp(ctx: DraftContext, op: OpOf<"typing-sound">, result: any): void {
	const { canvas, fps, typing: sounds } = ctx;
	if (op.volume !== undefined && !(typeof op.volume === "number" && Number.isFinite(op.volume))) throw new Error("typing-sound: volume is in dB, such as -6");
	// The text is only read: it can be locked.
	const named = resolveMatch(ctx.list, ctx.rootSceneId, op.match);
	if ("error" in named) throw new Error(named.error);
	const { element, sceneId } = named.hit;
	const label = element.agentId ?? element.name;
	if (element.type !== "text") throw new Error(`typing-sound is for a text, and ${label} is ${element.type}`);
	const path = addressOf(ctx.list, ctx.rootSceneId, sceneId, element.id).path;
	if (!path) throw new Error(`typing-sound: ${label} is on another timeline; send this in a draft with "sceneId": "${sceneId}"`);
	if (!sounds) throw new Error("typing-sound: the sound was not made; send the draft to an open editor");
	const parts = textTyping({ element, canvasHeight: canvas.height, fps });
	if (!parts.length) throw new Error(`typing-sound: no letter of ${label} is typed; give it {op: animate, in: typewriter} first`);
	const name = sounds.nameOf(element.name);
	const media = parts.map((part) => {
		const found = sounds.mediaOf(part, name);
		if (typeof found === "string") throw new Error(`typing-sound: ${found}`);
		return found;
	});
	const starts = parts.map((part) => typingStart(element, part));
	const idOf = (i: number) => (op.agent_id && i ? `${op.agent_id}-${i + 1}` : op.agent_id);
	const laid = typingLaid({ tracks: ctx.sceneOf(sceneId).tracks, text: element, name, starts, agentIds: parts.flatMap((_, i) => idOf(i) ?? []) });
	if (laid.length) ctx.editTracks(sceneId, (tracks) => {
		for (const track of tracks.audio) track.elements = track.elements.filter(({ id }) => !laid.some((old) => old.element.id === id));
	}, { noRipple: true });
	const inside = sceneId === ctx.rootSceneId ? undefined : { path };
	const added: unknown[] = [];
	for (const [i, part] of parts.entries()) {
		const start = mediaTimeToSeconds({ time: starts[i] }), duration = typingSeconds(part);
		const before: ParamValues | undefined = laid.find((old) => old.element.startTime === starts[i])?.element.params;
		const placed: any = {};
		ctx.add({ ...(op.track ?? { name: freeTrack(ctx, sceneId, starts[i], start + duration) }), type: "audio", ...(inside && { compound: inside }) }, {
			name, mediaId: media[i].id, start, duration,
			...(op.agent_id && { agent_id: idOf(i) }),
			params: { ...before, ...(op.volume !== undefined && { volume: op.volume }) },
		}, placed);
		added.push(placed);
	}
	ctx.finish.push(() => { result.elements = added.map((placed) => (placed as { element?: unknown }).element); });
	result.keys = parts.reduce((sum, { keys }) => sum + keys.length, 0);
	if (laid.length) result.replaced = laid.length;
}

/** The first of the tracks Typing, Typing 2, … that is heard and where nothing plays from `start` (ticks) to `end` (seconds). */
function freeTrack(ctx: DraftContext, sceneId: string, start: number, end: number): string {
	const { tracks } = ctx.sceneOf(sceneId);
	for (let number = 1; ; number++) {
		const name = number === 1 ? "Typing" : `Typing ${number}`;
		const named = [...tracks.overlay, tracks.main, ...tracks.audio].filter((track) => track.name === name);
		if (named.every((track) => track.type === "audio" && !track.locked && !track.muted && track.elements.every((clip) => clip.startTime + clip.duration <= start || mediaTimeToSeconds({ time: clip.startTime }) >= end))) return name;
	}
}
