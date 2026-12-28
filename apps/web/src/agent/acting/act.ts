// The MCP tool act: characters that stand in a 3D scene of the timeline already act there. Camera, lights and room stay
// as they are; only the characters' own clips change, and what they take in their hands is added. Asked again, they act
// anew from where they stand.
import { promises as fs } from "node:fs";
import { isGlb, readOwnCharacter, readStanding } from "@/model3d/own-character";
import { type OwnThing, readOwnThing } from "@/model3d/own-thing";
import { partsOf } from "@/model3d/named-parts";
import type { PropName } from "@/model3d/blocky-props";
import { PLACE_NAMES } from "@/model3d/blocky-place";
import { storedMediaFile } from "@/services/storage/server/files";
import { sceneCanvas } from "@/timeline/mixes";
import type { AgentElement } from "../elements";
import { timelineTranscript } from "../packed-transcript";
import { readReviewableProject } from "../transcript-view-server";
import { actingLines } from "./check-timeline";
import { type Args, type Context, glbOf, hitSounds, modelSource, slug, textMeasure } from "./make";
import { few, sent } from "./remake";
import type { Clip } from "./kept";
import { movesFor } from "./moves-server";
import type { Heard } from "./said";
import { type Animation, buildAnimation, heldBy, MAX_SECONDS, wardrobeOf, NARRATOR, propsUsed, readAnimation, readThings, thingsHeld } from "./script";
import { type Actor3d, actingClip, groundOf, isFigure, namesOf, sized, type Stage3d, stagesOf } from "./stage";

/** A larger file is not opened, in bytes. */
const LARGEST = 80 * 1024 * 1024;
const FIELDS = ["name", "parts", "holds", "face", "faces", "sits"], TAKES = ["projectId", "scene", "characters", "things", "lines", "actions", "moves", "alive"];
const isRaw = (value: unknown): value is Args => !!value && typeof value === "object" && !Array.isArray(value);
const refused = (problems: readonly string[]) => new Error(`Nothing was changed. Change ${problems.length === 1 ? "this" : `these ${problems.length} things`} and call act again:\n${problems.map((problem) => `- ${problem}`).join("\n")}`);
const list = (value: unknown): Args[] => (Array.isArray(value) ? value.filter(isRaw) : []);
const at = (time: number) => `${Math.round(time * 100) / 100}`;

/** The scene that is meant: named, or the one these people are in. */
function pickStage(stages: readonly Stage3d[], fast: readonly string[], scene: unknown, wanted: readonly string[]): Stage3d {
	const told = stages.map(({ name, clip, from, to, clips }) => `${name}${clip?.agentId ? ` (${clip.agentId})` : ""}, ${at(from)}–${at(to)} s, with ${[...namesOf(clips.filter(({ mediaId }) => mediaId)).named.keys()].slice(0, 12).join(", ")}`).join("; ");
	if (!stages.length) throw refused([`scene: ${fast.length ? `${fast.join(", ")} plays at another speed; set its speed to 1 first` : "this timeline has no 3D scene. make_animation makes one with everything in it"}`]);
	if (scene !== undefined) {
		const same = stages.filter(({ name, clip }) => [name, clip?.agentId, clip?.id, clip?.sceneId].some((each) => each?.toLowerCase() === String(scene).toLowerCase()));
		if (same.length === 1) return same[0];
		throw refused([`scene: ${same.length ? `${same.length} scenes are called ${String(scene)}; give the agentId or id of one` : `no ${JSON.stringify(scene)}`}. There: ${told}`]);
	}
	const having = stages.map((stage) => { const { find } = namesOf(stage.clips); return { stage, has: wanted.filter((name) => find(name)).length }; }), most = Math.max(...having.map(({ has }) => has)), best = having.filter(({ has }) => has === most);
	if (best.length === 1) return best[0].stage;
	throw refused([`scene: say which one. There: ${told}`]);
}

export async function act(args: Args, context: Context) {
	const { signal, stage: tell, filesRoot } = context, { projectId } = args;
	if (typeof projectId !== "string" || !projectId) throw new Error("projectId: from list_projects");
	const problems = Object.keys(args).filter((key) => !TAKES.includes(key)).map((key) => `act has no ${key}: it takes ${TAKES.join(", ")}`), notes: string[] = [];
	const { root, scenes, project, media } = await readReviewableProject(projectId, signal);
	if (!root) throw new Error("The project has no timeline.");
	const canvas = sceneCanvas({ scenes, sceneId: root.id, projectCanvas: project.settings.canvasSize });
	if (!Array.isArray(args.actions) || !args.actions.length) problems.push("actions: a list of {who, do, when}, who being the name of a character's clip");
	if (args.characters !== undefined && !Array.isArray(args.characters)) problems.push("characters: a list of {name, …}; only for whoever holds something, sits, or whose model names its joints otherwise");
	const characters = list(args.characters), actions = list(args.actions), lines = list(args.lines), text = (value: unknown): value is string => typeof value === "string" && !!value;
	const doers = [...characters.map(({ name }) => name), ...lines.map(({ who }) => who).filter((who) => who !== NARRATOR), ...actions.map(({ who }) => who)].filter(text);
	const { stages, fast } = stagesOf(root, scenes), stage = pickStage(stages, fast, args.scene, doers), id = `act-${slug(stage.clip?.agentId ?? stage.name)}`;
	// What somebody held the last time is no part of the scene.
	const { named, find } = namesOf(stage.clips.filter(({ agentId }) => !(agentId?.startsWith(`${id}-`) && agentId.includes("-thing-"))));
	if (stage.length > MAX_SECONDS) throw refused([`scene: it is ${Math.round(stage.length)} s long; people act for ${MAX_SECONDS} s at most. Cut its content in two`]);

	tell("reading the scene");
	const files = new Map<string, { glb: Uint8Array; file: ReturnType<typeof readStanding> } | null>();
	/** Why a clip has no model that can be read, by its name in the files. */
	const unread = new Map<string, string>();
	const read = async ({ mediaId }: Clip) => {
		if (!mediaId) return null;
		if (!files.has(mediaId)) {
			const stored = await storedMediaFile(projectId, mediaId).catch(() => null), info = stored && await fs.stat(stored.file).catch(() => null);
			let known: { glb: Uint8Array; file: ReturnType<typeof readStanding> } | null = null;
			if (stored && info && info.size > LARGEST) unread.set(mediaId, `its file is ${Math.round(info.size / 1024 / 1024)} MB, and act reads up to ${LARGEST / 1024 / 1024} MB`);
			else if (stored && info) try { const glb = new Uint8Array(await fs.readFile(stored.file)); if (isGlb(glb)) known = { glb, file: readStanding(glb) }; } catch (error) { unread.set(mediaId, `its .glb cannot be read here (${(error as Error).message})`); }
			files.set(mediaId, known);
		}
		signal.throwIfAborted();
		return files.get(mediaId)!;
	};
	const figures: string[] = [];
	for (const [name, clip] of named) { const known = await read(clip); if (known && isFigure(known.glb, known.file)) figures.push(name); }

	// Whoever does something, and whoever it is done to.
	const others = actions.flatMap(({ at: aim, to, faces }) => [aim, to, faces]).flatMap((name) => { const known = find(name); return known && figures.includes(known) ? [known] : []; });
	const wanted = [...new Set([...doers.flatMap((name) => { const known = find(name); if (!known) problems.push(`no ${JSON.stringify(name)} in ${stage.name}. Characters there: ${few(figures) || "none"}`); return known ?? []; }), ...others])];
	const people: Actor3d[] = [];
	for (const name of wanted) {
		const clip = named.get(name)!, given = characters.find((each) => find(each.name) === name), label = `characters ${name}`, known = await read(clip);
		for (const key of Object.keys(given ?? {})) if (!FIELDS.includes(key)) problems.push(`${label} has no ${key}: it takes ${FIELDS.join(", ")}`);
		if (given?.sits !== undefined && typeof given.sits !== "boolean") problems.push(`${label}.sits: true or false`);
		const parts = isRaw(given?.parts) ? given.parts as Record<string, string> : {};
		if (given?.parts !== undefined && !(isRaw(given.parts) && Object.values(parts).every(text))) { problems.push(`${label}.parts: what its model calls its joints, such as {"ArmR": "RightArm"}`); continue; }
		if (!known) { if (doers.some((who) => find(who) === name)) problems.push(`${name} cannot act: ${unread.get(clip.mediaId ?? "") ?? "its clip shows no .glb"}`); continue; }
		try { people.push({ name, clip, own: readOwnCharacter(known.glb, parts), ...known, ...(typeof given?.sits === "boolean" && { sits: given.sits }) }); } catch (error) {
			if (doers.some((who) => find(who) === name)) problems.push(`${name}: ${(error as Error).message}. When its file holds a whole scene, export each character and each thing as a .glb of its own and put them in as clips: act moves one character to a clip`);
		}
	}
	const { moves, problems: moveProblems, keep } = await movesFor(args.moves, { workspace: context.workspace, projectId, signal });
	problems.push(...moveProblems);
	if (!people.length) throw refused(problems.length ? problems : [`actions: nobody in them is a character of ${stage.name}. There: ${few(figures) || "none"}`]);

	// Machine.Slot: a part of something that stands there. Only then its parts are looked for.
	const inParts = (value: unknown): [string, string] | undefined => { const [, whole, part] = (text(value) && ![...named.values()].some((clip) => clip.name === value) && /^([^.]+)\.(.+)$/.exec(value)) || [], known = whole && find(whole); return known && part ? [known, part] : undefined; };
	const parted = new Set(actions.flatMap(({ at: aim }) => inParts(aim)?.[0] ?? []));
	const around = await Promise.all([...named].filter(([name]) => !people.some((each) => each.name === name)).map(async ([name, clip]) => { const known = await read(clip); return { name, clip, file: known?.file, ...(known && parted.has(name) && { parts: partsOf(known.glb) }) }; }));
	const { ground, people: cast } = groundOf(stage, people, around, canvas);
	// Their acting is written as numbers of their own, which are then not where they are seen.
	for (const { name, clip } of cast) if (clip.carried) problems.push(`${name} is attached to a clip that carries it elsewhere. Let it go first, it stays where it is seen: {"op":"set","match":{"id":"${clip.id}"},"attachTo":null}`);
	for (const { name, stands } of cast) if (stands.leans) problems.push(`${name} leans or lies. Stand them upright first: rotationX and rotationZ of the clip 0, transform.rotateX and transform.rotate too`);
	const given3d = readThings(args.things, [...named.keys()]), things = new Map<string, { glb: Uint8Array; own: OwnThing }>();
	problems.push(...given3d.problems);
	for (const [i, { name, model, ...how }] of given3d.things.entries()) {
		try { const glb = await glbOf(model, projectId, filesRoot); things.set(name, { glb, own: readOwnThing(glb, how) }); } catch (error) { problems.push(`things[${i}].model: ${(error as Error).message}`); }
	}

	const end = stage.zero + stage.length, spoken = timelineTranscript(root, scenes, media, { from: Math.max(0, stage.zero), to: end, groupWords: false });
	const heard = spoken.flatMap(({ phrases }) => phrases.map(({ text: word, start, end: stop }): Heard => ({ text: word, start, end: stop }))).sort((a, b) => a.start - b.start), unheard = [...new Set(spoken.flatMap(({ known, media: name }) => (known ? [] : [name])))];
	// The same names everywhere, however they were written.
	const same = (raw: Args, ...keys: string[]) => ({ ...raw, ...Object.fromEntries(keys.flatMap((key) => { const part = key === "at" ? inParts(raw.at) : undefined, known = part ? part.join(".") : find(raw[key]); return known ? [[key, known]] : []; })) });
	const names = people.map(({ name }) => name), byName = new Map(cast.map((each) => [each.name, { ...each, own: sized(each.own, each.share) }])), wardrobe = (who: string) => wardrobeOf(byName.get(who)?.own);
	const input = {
		...(args.lines !== undefined && { lines: Array.isArray(args.lines) ? args.lines.map((each) => (isRaw(each) ? same(each, "who") : each)) : args.lines }), alive: args.alive ?? 1, captions: false,
		scenes: [{ place: PLACE_NAMES[0], cast: names.map((who) => { const { holds, face, faces } = characters.find((each) => find(each.name) === who) ?? {}; return { who, at: who, ...(holds !== undefined && { holds }), ...(face !== undefined && { face }), ...(faces !== undefined && { faces: find(faces) ?? faces }) }; }), actions: Array.isArray(args.actions) ? args.actions.map((each) => (isRaw(each) ? same(each, "who", "at", "to", "faces") : each)) : [] }],
	};
	/** As whoever called it knows it: there is one scene, and its cast is `characters`. */
	const plain = (problem: string) => problem.replace(/^scenes\[0\]\.?/, "").replace(/^cast\[(\d+)\]/, (_, i) => `characters ${names[Number(i)]}`).replace(/^cast\b/, "characters").replace(/\bholds in cast\b/g, "holds in characters").replace(/\bgive cast holds\b/g, "give holds in characters");
	const { animation, problems: wrong } = readAnimation(input, names, { heard, length: null, wardrobe, things: [...things.keys()], moves, within: { from: stage.zero, to: end, ground } });
	// Somebody who cannot act is told already, not once more for all they do.
	const heardAt = await hitSounds(animation as Animation, context);
	problems.push(...heardAt.problems.map(plain));
	const missing = doers.filter((name) => !names.includes(find(name) ?? ""));
	problems.push(...wrong.map(plain).filter((problem) => !missing.some((name) => problem.includes(`no ${JSON.stringify(find(name) ?? name)}`) && /\.who\b/.test(problem))));
	if (problems.length) throw refused([...new Set(problems), ...(unheard.length && wrong.some((problem) => /when|until|lines/.test(problem)) ? [`The words of ${few(unheard)} are not known: get_words first, or give seconds of the timeline`] : [])]);
	if (!input.lines && heard.length) notes.push("No lines are given, so no mouth moves: say who says what with lines.");
	notes.push(...await keep());

	tell("placing the acting");
	const props = propsUsed(animation), held = thingsHeld(animation), models = new Map<string, Awaited<ReturnType<typeof modelSource>>>();
	for (const { name, clip, own } of people) {
		const holds = props.get(name) as PropName[] | undefined;
		if (own.missing.length) notes.push(`The model of ${name} has no ${own.missing.join(", ")}, so these stay still. Called otherwise in the file? Say so with parts.`);
		if (holds && !own.joints.has("HandR")) notes.push(`${name} has no HandR, so nobody sees them hold the ${holds.join(", ")}.`);
		models.set(name, await modelSource(projectId, clip.name, own.build(holds), context));
	}
	for (const [name, { glb }] of things) if (held.has(name)) models.set(name, await modelSource(projectId, name, glb, context)); else notes.push(`${name} is in nobody's hand: give it to somebody with holds or take-out.`);
	const built = buildAnimation(animation as Animation, { canvas, id, assets: { character: (who) => ({ ...models.get(who)!, own: byName.get(who)!.own }), thing: (name) => ({ ...models.get(name)!, own: things.get(name)!.own }), place: () => ({}), sky: () => ({}), sound: (file) => heardAt.seconds.get(file) ?? 0 } });
	const elements = (built.scenes[0].compound as { elements: AgentElement[] }).elements, before = stage.clips.filter(({ agentId }) => names.some((who) => agentId?.startsWith(heldBy(id, who))));
	const ops: Args[] = [
		// By their own id: a scene of the same name can hold things called the same.
		...before.map((held) => ({ op: "delete", match: { id: held.id } })),
		...cast.flatMap((each, i): Args[] => {
			const source = models.get(each.name)!, match = { id: each.clip.id };
			return [
				...("mediaId" in source ? (source.mediaId === each.clip.mediaId ? [] : [{ op: "replace-media", match, toMediaId: source.mediaId }]) : [{ op: "replace-media", match, asset: source.asset }]),
				{ op: "set", match, ...actingClip(each, elements[i]), keyframesMode: "replace" },
			];
		}),
		...elements.slice(cast.length).map(({ track, ...element }: AgentElement & { track?: { name: string } }) => ({ op: "add", element, track: { name: track?.name ?? element.name, ...(stage.clip && { compound: { id: stage.clip.id } }) } })),
	];
	const { failed, staged } = await sent(ops, `Acting in ${stage.name}`, projectId, root.id, context);

	tell("looking over the acting");
	const check = await (async () => {
		try {
			const now = await readReviewableProject(projectId, signal);
			return now.root ? await actingLines({ projectId, scene: now.root, scenes: now.scenes, canvas, from: stage.from, to: stage.to, measure: textMeasure(), signal }) : [];
		} catch (error) { signal.throwIfAborted(); console.warn("The acting was not looked over.", error); return []; }
	})();
	const does = animation.scenes[0].actions.map((action) => ({ who: action.who, does: action.do, from: Math.round((action.from + stage.zero) * 100) / 100 })), step = Math.max(1, does.length / 6);
	return {
		projectId, scene: stage.name, from: stage.from, to: stage.to, acting: names, does: does.map(({ who, does: what, from }) => `${from} ${who} ${what}`),
		look: { times: [...new Set(Array.from({ length: Math.min(6, does.length) }, (_, i) => Math.round(Math.min(stage.to - 0.05, does[Math.floor(i * step)].from + 0.6) * 100) / 100))].filter((time) => time >= stage.from) },
		...(staged && { staged: true }), ...(check.length && { check }), ...((notes.length || built.notes.length || failed.length) && { notes: [...notes, ...built.notes.map(plain), ...failed] }),
	};
}
