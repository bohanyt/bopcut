// The `held` field of a clip in a draft and of a scene of make_animation: a camera (or a clip) moves as if a phone in
// somebody's hands filmed it. It names a movement made by code ("walk") or a video whose camera movement is taken
// ({"video": "walk.mp4"}), and becomes the clip's `held.*` settings (rendering/held.ts). A video is measured on the
// server before the draft runs (held-measure.ts), so what reaches a timeline is a short curve and no file.
//
// A kept curve is some 1,300 letters that say nothing to who reads them, so a read of the timeline shows its name
// instead (heldShort: "walk.mp4 from 0 s #1f0k3ab"), and the same name sent back stands for the curve.
import { HELD_MOVES, heldCurve, heldShort, isHeldShort } from "@/rendering/held";
import type { ParamValues } from "@/params";
import type { TScene } from "@/timeline";

type Fields = Record<string, unknown>;

/** A clip's settings as they are read: a kept curve by its name. The same object without one. */
export const readParams = <T extends Fields | ParamValues>(params: T): T =>
	(typeof params?.["held.curve"] === "string" && params["held.curve"] ? { ...params, "held.curve": heldShort(params["held.curve"]) } : params);

/** `value` (an op, a list of them, an event) with every kept curve in it as `change` gives it; the same object where that changes none. */
export function withCurves<T>(value: T, change: (curve: string) => string): T {
	if (!value || typeof value !== "object") return value;
	if (Array.isArray(value)) {
		const next = value.map((each) => withCurves(each, change));
		return next.some((each, i) => each !== value[i]) ? next as T : value;
	}
	const fields = value as Fields;
	let next = fields;
	for (const [key, own] of Object.entries(fields)) {
		// Also in a small change of one setting: {field: "params.held.curve", from, to}.
		const curve = key === "held.curve" || (fields.field === "params.held.curve" && (key === "from" || key === "to"));
		const changed = curve ? (typeof own === "string" && own ? change(own) : own) : withCurves(own, change);
		if (changed !== own) next = { ...next, [key]: changed };
	}
	return next as T;
}

/** For `withCurves`: the curve a name stands for, among the clips of `scenes`. Throws for one that none of them has. */
export const curveNamed = (scenes: () => Iterable<TScene>) => (given: string): string => {
	if (heldCurve(given)) return given;
	for (const { tracks } of scenes()) {
		for (const track of [...tracks.overlay, tracks.main, ...tracks.audio]) {
			for (const { params } of track.elements) {
				const kept = params["held.curve"];
				if (typeof kept === "string" && kept && heldShort(kept) === given) return kept;
			}
		}
	}
	throw new Error(`held.curve: no clip here has the movement ${JSON.stringify(given.slice(0, 90))}. Leave it out to keep a clip's own, or take one from a video: held: {"video": "its file"}`);
};

/** What a clip's `held.*` settings say in one line, which `held` takes back: `walk, strength 0.8`. Undefined without a movement. */
export function heldLine(params: Fields): string | undefined {
	const like = params["held.like"], curve = params["held.curve"];
	if (typeof like !== "string" || like === "none") return undefined;
	const much = ([["strength", 1], ["smooth", 0], ["start", 0]] as const).flatMap(([key, usual]) => {
		const value = params[`held.${key}`];
		return typeof value === "number" && value !== usual ? [`${key === "start" && like === "jolt" ? "at" : key} ${Math.round(value * 1000) / 1000}`] : [];
	});
	return [like !== "video" ? like : typeof curve === "string" && curve ? heldShort(curve) : "from a video, none taken yet", ...much].join(", ");
}

/** What goes with a movement and is nothing without one. */
const WITH_MOVEMENT = ["held.curve", "held.strength", "held.smooth", "held.start"] as const;
/** The settings that go too when `given` takes the movement off a clip, but for those it sets itself. */
export const goWithHeld = (given: Fields | undefined): string[] => (given?.["held.like"] === "none" ? WITH_MOVEMENT.filter((key) => given[key] === undefined) : []);

/** The field a line of `heldLine` (or a name alone) stands for. */
function fromLine(line: string): Fields {
	const given: Fields = {};
	let rest = line.trim();
	for (let part = /^(.*), (strength|smooth|start|at) (\d+(?:\.\d+)?)$/.exec(rest); part; part = /^(.*), (strength|smooth|start|at) (\d+(?:\.\d+)?)$/.exec(rest)) {
		given[part[2]] = Number(part[3]);
		rest = part[1];
	}
	return { ...given, [isHeldShort(rest) ? "curve" : "like"]: rest };
}

const TAKES = ["like", "video", "curve", "strength", "smooth", "start", "seconds", "at"] as const;
const MOVES = HELD_MOVES.join(", ");
const SAY = `held takes one of like (${MOVES}, none) and video (a file), with strength (0 to 2), smooth (0 to 1), start (seconds) and, for a jolt, at (the second it comes)`;

const isFields = (value: unknown): value is Fields => !!value && typeof value === "object" && !Array.isArray(value);
const within = (value: unknown, least: number, most: number): value is number => typeof value === "number" && value >= least && value <= most;

/** The video a `held` field still names: its movement has to be measured first. */
export const heldVideo = (held: unknown): string | undefined => (isFields(held) && typeof held.video === "string" && held.video ? held.video : undefined);

/**
 * The settings a `held` field stands for. `false` and "none" take the movement off, a name alone is that movement.
 * Throws with what to send instead; a video that was not measured is one of those.
 */
export function heldParams(held: unknown, where: string): Fields {
	if (held === false || held === "none") return { "held.like": "none" };
	const given: Fields = typeof held === "string" ? fromLine(held) : isFields(held) ? held : {};
	const unknown = Object.keys(given).filter((key) => !(TAKES as readonly string[]).includes(key));
	const sources = ["like", "video", "curve"].filter((key) => given[key] !== undefined);
	if (unknown.length || sources.length !== 1) throw new Error(`${where}.held: ${unknown.length ? `unknown ${unknown.join(", ")}; ` : ""}${SAY}`);
	const { like, video, curve, strength, smooth, start, seconds, at } = given;
	if (video !== undefined) {
		throw new Error(typeof video === "string" && video
			? `${where}.held.video: the movement of ${video} is measured when the draft is sent with submit_draft, or the animation with make_animation. Here, send like: ${MOVES}`
			: `${where}.held.video: a video file under the agent files folder, or the name of one of the project's media`);
	}
	if (like !== undefined && like !== "none" && !(HELD_MOVES as readonly unknown[]).includes(like)) throw new Error(`${where}.held.like: ${JSON.stringify(like)} is none of ${MOVES}, none. For the movement of a video: {"video": "its file"}`);
	if (curve !== undefined && !(typeof curve === "string" && (heldCurve(curve) || isHeldShort(curve)))) throw new Error(`${where}.held.curve: not a measured movement. Send video with a file, or like: ${MOVES}`);
	if (strength !== undefined && !within(strength, 0, 2)) throw new Error(`${where}.held.strength: 0 to 2 (1 is the movement as it is)`);
	if (smooth !== undefined && !within(smooth, 0, 1)) throw new Error(`${where}.held.smooth: 0 to 1 (1 takes the fast trembling out)`);
	if (seconds !== undefined && curve === undefined) throw new Error(`${where}.held.seconds: how much of a video is measured; it goes with video`);
	if (at !== undefined && (like !== "jolt" || start !== undefined || !within(at, 0, 3600))) throw new Error(`${where}.held.at: the second of the clip a jolt comes at, with like: "jolt" and without start`);
	if (start !== undefined && !within(start, 0, 3600)) throw new Error(`${where}.held.start: seconds, 0 or more: where in the movement the clip begins (in a video: where its movement is taken from)`);
	return {
		"held.like": curve !== undefined ? "video" : like,
		// Another movement takes the measured one off the clip.
		"held.curve": curve ?? "",
		...(strength !== undefined && { "held.strength": strength }),
		...(smooth !== undefined && { "held.smooth": smooth }),
		// It begins at its own start, whatever the movement before it did.
		"held.start": at ?? start ?? 0,
	};
}

/** The same holder with its `held` written as settings; itself when it has none, or one that `heldParams` refuses. */
export function withHeld<T extends Fields>(holder: T, where = "clip"): T {
	if (holder.held === undefined || (holder.params !== undefined && !isFields(holder.params))) return holder;
	let params: Fields;
	try {
		params = heldParams(holder.held, where);
	} catch {
		return holder;
	}
	const { held: _, ...rest } = holder;
	// What the clip's own params say wins: they are the more exact word.
	return { ...rest, params: { ...params, ...(rest.params as Fields | undefined) } } as unknown as T;
}

/** The op with `held` on it (set) or on its element (add, replace) written as settings. */
export function heldMeant<T extends Fields>(op: T): T {
	const set = op.op === "set" ? withHeld(op, "set") : op;
	if (!isFields(set.element)) return set;
	const element = withHeld(set.element, String(set.element.agent_id ?? set.element.name ?? "element"));
	return element === set.element ? set : { ...set, element };
}

/** Throws for a `held` that is still there when its op runs: what `heldParams` says of it, or where it goes. */
export function checkHeld(op: Fields): void {
	const element = isFields(op.element) ? op.element : undefined;
	if (op.op === "set" && op.held !== undefined) heldParams(op.held, "set");
	if (element?.held !== undefined) heldParams(element.held, String(element.agent_id ?? element.name ?? "element"));
	if (op.held !== undefined && op.op !== "set") throw new Error(`${String(op.op)}: held goes on the clip: in element, or on a set`);
}

type Measure = (input: { video: string; start?: number; seconds?: number }) => Promise<{ curve: string }>;

/** Measures the video of one `held` field and gives the field with the curve in its place. */
async function measured(held: Fields, where: string, measure: Measure): Promise<Fields> {
	const { video, start, seconds, ...rest } = held;
	if (start !== undefined && !within(start, 0, 86_400)) throw new Error(`${where}.held.start: the second of the video its movement is taken from, 0 or more`);
	if (seconds !== undefined && !within(seconds, 1, 20)) throw new Error(`${where}.held.seconds: how much of the video is measured, 1 to 20 (6 when left out)`);
	const { curve } = await measure({ video: video as string, ...(start !== undefined && { start: start as number }), ...(seconds !== undefined && { seconds: seconds as number }) }).catch((error: unknown) => {
		// Which clip's video it was.
		if (error instanceof Error) error.message = `${where}.held.video: ${error.message.replace(/^held\.video: /, "")}`;
		throw error;
	});
	return { ...rest, curve };
}

/** The holders (ops with their elements, or scenes) with every video of a `held` measured. */
export async function measureHeldFields<T extends Fields>(holders: readonly T[], where: (holder: T, index: number) => string, measure: Measure): Promise<T[]> {
	const out = [...holders];
	for (const [index, holder] of holders.entries()) {
		if (!isFields(holder)) continue;
		if (heldVideo(holder.held)) out[index] = { ...holder, held: await measured(holder.held as Fields, where(holder, index), measure) };
		const element = isFields(holder.element) ? holder.element : undefined;
		if (element && heldVideo(element.held)) {
			out[index] = { ...out[index], element: { ...element, held: await measured(element.held as Fields, String(element.agent_id ?? element.name ?? where(holder, index)), measure) } };
		}
	}
	return out;
}
