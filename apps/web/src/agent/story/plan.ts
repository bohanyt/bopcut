// The plan of a story video: what the narrator says and what is seen meanwhile, and the real clips in between, with
// their own sound. Read here and checked whole, so everything wrong with it is told in one answer.

/** What of a picture is seen: `crop`: percent taken off each side (subtitles in the picture, a game's bars); `at`: the spot kept in the middle, in percent; `whole`: all of it, with bars. */
export type Framing = { crop?: Partial<Record<"top" | "bottom" | "left" | "right", number>>; at?: [number, number]; whole?: boolean };
/** One picture or video under the narration. `when`: the words it comes with, or seconds into the line. */
export type ShotPlan = Framing & { file?: string; need?: string; from?: number; when?: string | number };
export type SayPlan = { kind: "say"; say: string; voice?: string; show: ShotPlan[]; pause: number; music?: number | false };
export type SaidPlan = { who?: string; says: string; from?: number; to?: number };
export type ClipPlan = Framing & { kind: "clip"; clip: string; from: number; to: number; said?: SaidPlan[]; volume: number };
export type PartPlan = SayPlan | ClipPlan;

const FIELDS = {
	say: ["say", "voice", "show", "pause", "music"], clip: ["clip", "from", "to", "crop", "at", "whole", "said", "volume"],
	shot: ["file", "need", "from", "when", "crop", "at", "whole"], said: ["who", "says", "from", "to"],
} as const;
const SIDES = ["top", "bottom", "left", "right"] as const;
/** Seconds of quiet after a line of the narrator, before the next thing. */
const PAUSE = 0.2, MAX_PARTS = 300;

type Raw = Record<string, unknown>;
const isRaw = (value: unknown): value is Raw => !!value && typeof value === "object" && !Array.isArray(value);
const isText = (value: unknown): value is string => typeof value === "string" && !!value.trim();
const isTime = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value) && value >= 0;

/** The parts in order, and everything wrong with them. */
export function readParts(value: unknown): { parts: PartPlan[]; problems: string[] } {
	const problems: string[] = [];
	if (!Array.isArray(value) || !value.length || value.length > MAX_PARTS) return { parts: [], problems: [`parts: a list of 1 to ${MAX_PARTS}, in the order they are seen, each {say, show} or {clip, from, to}`] };
	const strange = (raw: Raw, label: string, kind: keyof typeof FIELDS) => {
		for (const key of Object.keys(raw)) if (!(FIELDS[kind] as readonly string[]).includes(key)) problems.push(`${label} has no ${key}: it takes ${FIELDS[kind].join(", ")}`);
	};
	const framing = (raw: Raw, label: string): Framing => {
		const { crop, at, whole } = raw, made: Framing = {};
		if (crop !== undefined) {
			const sides = isRaw(crop) ? Object.entries(crop) : [], share = (a: string, b: string) => [a, b].reduce((sum, side) => sum + (isRaw(crop) && isTime(crop[side]) ? (crop[side] as number) : 0), 0);
			if (!sides.length || sides.some(([side, cut]) => !(SIDES as readonly string[]).includes(side) || !isTime(cut)) || share("top", "bottom") > 90 || share("left", "right") > 90) problems.push(`${label}.crop: percent of the picture to take off, such as {"bottom": 15}, of ${SIDES.join(", ")}`);
			else made.crop = crop as Framing["crop"];
		}
		if (at !== undefined) {
			if (!Array.isArray(at) || at.length !== 2 || !at.every((each) => isTime(each) && each <= 100)) problems.push(`${label}.at: the spot to keep in the middle, [x, y] in percent of the picture: [50, 50] is its middle`);
			else made.at = at as [number, number];
		}
		if (whole !== undefined && typeof whole !== "boolean") problems.push(`${label}.whole: true or false`);
		else if (whole) made.whole = true;
		return made;
	};
	const shot = (raw: unknown, label: string): ShotPlan[] => {
		if (isText(raw)) return [{ file: raw }];
		if (!isRaw(raw)) { problems.push(`${label}: a file, or {file, when}`); return []; }
		strange(raw, label, "shot");
		const { file, need, from, when } = raw;
		if (isText(file) === isText(need)) problems.push(`${label}: file, a picture or video from find_media, or need: in words, what is still to be found or made`);
		if (from !== undefined && !isTime(from)) problems.push(`${label}.from: seconds into the video`);
		if (when !== undefined && !isText(when) && !isTime(when)) problems.push(`${label}.when: the words of the line it comes with, or seconds into the line`);
		return [{ ...(isText(file) ? { file } : { need: isText(need) ? need.trim() : "" }), ...(isTime(from) && { from }), ...((isText(when) || isTime(when)) && { when }), ...framing(raw, label) }];
	};
	const parts = value.flatMap((raw: unknown, i): PartPlan[] => {
		const label = `parts[${i}]`;
		if (!isRaw(raw) || ("say" in raw) === ("clip" in raw)) { problems.push(`${label}: either say (the narrator's words) with show, or clip (a video that plays with its own sound) with from and to`); return []; }
		if ("clip" in raw) {
			strange(raw, label, "clip");
			const { clip, from, to, said, volume = 0 } = raw;
			if (!isText(clip)) problems.push(`${label}.clip: a video from find_media`);
			if (!isTime(from) || !isTime(to) || to - from < 0.3) problems.push(`${label}: from and to are seconds of the video, to at least 0.3 after from`);
			if (typeof volume !== "number" || !Number.isFinite(volume)) problems.push(`${label}.volume: dB louder or softer than bopcut makes it`);
			let lines: SaidPlan[] | undefined;
			if (said !== undefined) {
				if (!Array.isArray(said)) problems.push(`${label}.said: a list of {who, says}, in the order it is said; an empty one for no captions`);
				else lines = said.flatMap((each: unknown, j): SaidPlan[] => {
					const where = `${label}.said[${j}]`, line: unknown = isText(each) ? { says: each } : each;
					if (!isRaw(line)) { problems.push(`${where}: {who, says}`); return []; }
					strange(line, where, "said");
					const { who, says, from: start, to: end } = line;
					if (!isText(says) || (who !== undefined && !isText(who))) problems.push(`${where}: says, the words, and who, a name`);
					if ((start !== undefined && !isTime(start)) || (end !== undefined && !(isTime(end) && (!isTime(start) || end > start)))) problems.push(`${where}: from and to are seconds of the video, as those of the clip`);
					return isText(says) ? [{ says, ...(isText(who) && { who: who.trim() }), ...(isTime(start) && { from: start }), ...(isTime(end) && { to: end }) }] : [];
				});
			}
			return [{ kind: "clip", clip: String(clip), from: Number(from), to: Number(to), volume: Number(volume), ...(lines && { said: lines }), ...framing(raw, label) }];
		}
		strange(raw, label, "say");
		const { say, voice, show, pause = PAUSE, music } = raw;
		if (!isText(say)) problems.push(`${label}.say: the narrator's words`);
		if (voice !== undefined && !isText(voice)) problems.push(`${label}.voice: a recording of this line alone, from find_media`);
		if (!isTime(pause) || pause > 10) problems.push(`${label}.pause: seconds of quiet after the line, up to 10`);
		if (music !== undefined && music !== false && !isTime(music)) problems.push(`${label}.music: false for none under this line, or seconds into the music to go on from`);
		const shots = (Array.isArray(show) ? show : show === undefined ? [] : [show]).flatMap((each: unknown, j) => shot(each, Array.isArray(show) ? `${label}.show[${j}]` : `${label}.show`));
		for (const [j, { when }] of shots.entries()) if (j && when === undefined) problems.push(`${label}.show[${j}].when: the words of the line it comes with (only the first one starts with the line)`);
		return [{ kind: "say", say: String(say).trim(), ...(isText(voice) && { voice }), show: shots.length ? shots : [{ need: `a picture for "${String(say).trim().slice(0, 80)}"` }], pause: Number(pause), ...((music === false || isTime(music)) && { music }) }];
	});
	return { parts, problems };
}
