// People who act in a space: from a script (who does what to whom, and when) to the keyframes of their clips. Nothing of
// it is drawn, so it needs no graphics card and no page.

import * as THREE from "three";
import { clipKeys, partKeys, rowsOfClip } from "./act/keys.js";
import { readOwnCharacter, spaceOf, worldsOf } from "./act/figure.js";
import { glbJsonRange } from "./act/glb.js";
import { partNamed, partsOf } from "./act/named-parts.js";
import { readPlace } from "./act/own-place.js";
import { play } from "./act/play.js";
import { propsUsed, MOST_SECONDS, NARRATOR, readScript, staysPut } from "./act/read.js";
import { sized, stageOf, standsOf } from "./act/stage.js";
import { readOwnThing, readThings } from "./act/thing.js";
import { pose } from "./model.js";
import { cameraOf, isTool, placeOf, REST_CAMERA, towardCamera } from "./scene.js";
import { isModel, modelOf } from "./settings.js";
import { fileMatrix, standModel } from "./stand.js";

/** A second, in the ticks of the timeline. */
const SECOND = 120000;

/** The marks of clips the last acting made: things in hands, the words of a hit. They go away with it. */
const LAST = ["model.carried", "model.hit"];

/** The names of clips as a script has them: "Red Fox.glb" is also "red fox" and "Red-Fox". */
const plain = (name) =>
	name
		.toLowerCase()
		.replace(/\.(glb|gltf|vrm|fbx|obj)$/, "")
		.replace(/[-_]/g, " ")
		.trim();

/**
 * `{ clip: { "part.ArmR.rotationX": [[second, value], …] } }` for everybody who acts: seconds of the clip, and
 * `"hold"` as a third for what jumps. `reply` is what `model.act` answered, with people as ids and times as seconds;
 * `carried`: a new clip for every time one of the message's `things` is in a hand. `message` is what was sent, for its
 * lines, things, moves and characters; of a scene that plays its kept script again the answer has them. `look` reads the
 * frames and files of the scene.
 */
export async function actedOf(reply, { film, look, message = {} }) {
	const sent = { ...message, ...reply };
	const clips = film.clips.filter(
		({ type, definitionId = "", hidden, params }) =>
			!hidden && type !== "audio" && type !== "effect" && !/3d$/.test(definitionId) && !LAST.some((mark) => params?.[mark] !== undefined),
	);
	/** A clip by its id or a name of it; anything else as it is. */
	const idOf = (name) => {
		if (typeof name !== "string") return name;
		const found =
			clips.find(({ id }) => id === name) ??
			clips.find((clip) => clip.name.toLowerCase() === name.toLowerCase()) ??
			clips.find((clip) => plain(clip.name) === plain(name));
		return found?.id ?? name;
	};
	// People are told by the name of their clip, each by one of its own.
	const nameOf = new Map();
	for (const { id, name } of clips) {
		const word = name.replace(/\.[a-z0-9]{2,5}$/i, "").trim() || id;
		const taken = new Set(nameOf.values());
		let own = word;
		for (let nth = 2; taken.has(own); nth++) own = `${word} ${nth}`;
		nameOf.set(id, own);
	}
	const called = (name) => nameOf.get(idOf(name)) ?? name;
	const partOf = (name) => {
		const [, whole, part] = (typeof name === "string" && !nameOf.has(idOf(name)) && /^([^.]+)\.(.+)$/.exec(name)) || [];
		return part && nameOf.has(idOf(whole)) ? [idOf(whole), part] : undefined;
	};
	const calledPart = (name) => (partOf(name) ? `${nameOf.get(partOf(name)[0])}.${partOf(name)[1]}` : called(name));
	const list = (value) => (Array.isArray(value) ? value.filter((each) => each && typeof each === "object") : []);

	const length = film.seconds;
	if (length > MOST_SECONDS) throw Error(`This scene is ${Math.round(length)} s long, and people act for ${MOST_SECONDS} s at most. Cut it in two.`);

	// Whoever does something, speaks, or has something done to them.
	const characters = list(sent.characters).map((each) => ({ ...each, name: called(each.name) }));
	const lines = Array.isArray(sent.lines)
		? sent.lines.map((each) => ({ ...each, ...(each?.who !== NARRATOR && { who: called(each?.who) }) }))
		: sent.lines;
	const actions = reply.actions.map((each) => ({
		...each,
		who: called(each.who),
		...(each.at !== undefined && { at: calledPart(each.at) }),
		...(each.to !== undefined && { to: called(each.to) }),
		...(each.faces !== undefined && { faces: called(each.faces) }),
	}));
	const doers = new Set(
		[...reply.people, ...list(sent.characters).map(({ name }) => idOf(name)), ...list(sent.lines).map(({ who }) => idOf(who))].filter((id) =>
			nameOf.has(id),
		),
	);
	const others = reply.actions.flatMap(({ at, to, faces }) => [at, to, faces].map(idOf)).filter((id) => nameOf.has(id) && !doers.has(id));

	const people = [];
	const around = [];
	const wantsParts = new Set(reply.actions.flatMap(({ at }) => partOf(at)?.[0] ?? []));
	for (const clip of clips) {
		const { id } = clip;
		const seen = await seenAt(look, clip);
		if (!seen) continue;
		const name = nameOf.get(id);
		const isDoer = doers.has(id);
		if (!seen.bytes) {
			if (isDoer) throw Error(`"${name}" is no model, so it cannot act.`);
			around.push({ name, place: [seen.place.x * look.unit, -seen.place.y * look.unit, seen.place.z * look.unit] });
			continue;
		}
		const stood = standing(seen, clip);
		let figure;
		if (isDoer || others.includes(id)) {
			try {
				figure = readOwnCharacter(seen.bytes, characters.find((each) => each.name === name)?.parts);
			} catch (error) {
				if (isDoer) throw Error(`"${name}" cannot act: ${error.message}.`);
			}
		}
		if (figure) people.push({ id, name, clip, figure, ...stood, sits: characters.find((each) => each.name === name)?.sits });
		else around.push({ name, ...boxesOf(seen.bytes, wantsParts.has(id)), matrix: stood.matrix });
	}
	if (!people.length) throw Error("Nobody who acts is seen in this scene.");
	const cast = people.map((each) => ({ ...each, stands: standsOf(each) }));
	const led = cast.find(({ clip }) => clip.attachedTo);
	if (led) throw Error(`"${led.name}" is attached to another clip and goes where that one goes. Detach it first.`);
	const lying = cast.find(({ stands }) => stands.leans);
	if (lying) throw Error(`"${lying.name}" leans or lies. Stand them upright first.`);

	const cuts = film.clips.filter(({ definitionId, hidden }) => definitionId === "camera3d" && !hidden).sort((a, b) => b.duration - a.duration);
	const eyeAt = (time) => eyeOf(look.frame(Math.max(0, Math.min(time, length - 0.001))), look.unit);
	// The camera that is seen the longest says where the front is.
	const ground = stageOf(cast, around, { eyeAt, seen: cuts.length ? (cuts[0].startTime + cuts[0].duration / 2) / SECOND : 0 });
	// "Hall.Door" of a place is the spot of that name in it.
	for (const { name, spots } of ground.places)
		for (const each of actions)
			for (const field of ["at", "to"]) {
				const [whole, part] = [String(each[field]).slice(0, name.length + 1), String(each[field]).slice(name.length + 1)];
				if (whole.toLowerCase() === `${name}.`.toLowerCase()) each[field] = partNamed(spots, part) ?? each[field];
			}
	const figures = new Map(cast.map(({ name, figure, stands }) => [name, sized(figure, stands.scale / ground.scale)]));
	const given = readThings(sent.things, [...nameOf.values()]);
	const things = new Map();
	for (const [i, { name, model, ...how }] of given.things.entries()) {
		try {
			things.set(name, readOwnThing((await look.file(model)).bytes, how));
		} catch (error) {
			given.problems.push(`things[${i}].media: ${error.message}`);
		}
	}
	const { script, problems } = readScript(
		{ actions, lines, characters, moves: sent.moves, alive: sent.alive },
		{
			names: cast.map(({ name }) => name),
			heard: (reply.words ?? []).map(([text, start, end]) => ({ text, start, end })),
			ground,
			length,
			figures,
			things: given.things.map(({ name }) => name),
			bySaid: (i) => (reply.said ?? []).some(([at, field]) => at === i && field === "when"),
		},
	);
	problems.unshift(...given.problems);
	if (!problems.length)
		for (const [name, props] of propsUsed(script))
			for (const prop of props)
				if (!cast.find((each) => each.name === name).figure.file.nodes.some((node) => node.name === prop))
					problems.push(`the model of ${name} has no ${prop} to hold. Send one in things: [{"name": "Own${prop}", "media": a 3D model of the project}]`);
	const cut = problems.length ? [] : unseen(script.actions, cast, problems);
	if (problems.length) throw Error(`This cannot be acted. ${[...new Set(problems)].join(". ")}.`);

	const { unit } = look;
	const { people: moved, carried, notes } = play(script, { ground, figures, things, pixels: 1 / unit });
	notes.push(...cut);
	for (const name of things.keys())
		if (!carried.some(({ what }) => what === name)) notes.push(`${name} is in nobody's hand: give it to somebody with "holds" or "take-out".`);
	const out = {};
	for (const { id, name, clip, figure, at, stands } of cast) {
		const { keys, still } = moved.get(name);
		const rows = new Map([
			...partKeys(keys, figure, { length, still }),
			...clipKeys(keys, { at, ground: stands.ground, heading: stands.heading, unit, length }),
		]);
		// A joint that was turned by hand, and does nothing in the script, goes back to rest.
		for (const path of [...Object.keys(clip.params ?? {}), ...Object.keys(clip.animations ?? {})]) {
			const [, part, what] = /^part\.([^.]+)\.((?:rotation|position)[XYZ])$/.exec(path) ?? [];
			if (part && figure.came.names.has(part) && !rows.has(path) && what) rows.set(path, [{ time: 0, value: 0, interpolation: "hold" }]);
		}
		out[id] = Object.fromEntries(
			[...rows].map(([path, all]) => [
				path,
				rowsOfClip(
					all.sort((a, b) => a.time - b.time),
					clip.startTime / SECOND,
					clip.duration / SECOND,
					clip.params?.[path],
				),
			]),
		);
	}
	return { acted: out, ...(carried.length && { carried: carried.map((each) => clipOf(each, given.things)) }), notes };
}

/** What leaves somebody another way than before, so that it is seen even in a clip that begins after it. */
const LEAVES = ["sit", "stand", "turn", "take-out", "put-away", "feel"];

/** What to remark on actions that are partly outside the clip of whoever does them. One that is wholly outside goes to `problems`. */
function unseen(actions, cast, problems) {
	const short = (seconds) => Number(seconds.toFixed(2));
	const notes = [];
	for (const action of actions) {
		const { clip } = cast.find(({ name }) => name === action.who);
		const [begins, ends] = [clip.startTime / SECOND, (clip.startTime + clip.duration) / SECOND];
		const lasts = action.to - action.from;
		const [before, after] = [begins - action.from, action.to - ends].map((seconds) => Math.max(0, seconds));
		const there = `the clip of ${action.who} is there from ${short(begins)} to ${short(ends)} s`;
		const what = `${action.label}: ${action.do}`;
		if (action.from > ends - 0.01) problems.push(`${what} begins at ${short(action.from)} s, and ${there}`);
		else if (action.to < begins + 0.01) {
			if (LEAVES.includes(action.do) || staysPut(action)) notes.push(`${what} is over at ${short(action.to)} s, and ${there}: only how it leaves them is seen`);
			else problems.push(`${what} goes from ${short(action.from)} to ${short(action.to)} s, and ${there}`);
		} else if (before + after > 0.05) {
			const parts = [before > 0.05 && `the first ${short(before)} s`, after > 0.05 && `the last ${short(after)} s`].filter(Boolean);
			notes.push(`${what} takes ${short(lasts)} s, and ${parts.join(" and ")} of it ${parts.length > 1 ? "are" : "is"} not seen: ${there}`);
		}
	}
	return notes;
}

/** A thing in a hand as the clip that shows it: its file, when it is there, what stays and what moves. */
function clipOf({ what, scale, start, duration, keyframes }, things) {
	const rows = new Map();
	for (const { path, time, value } of keyframes) rows.set(path, [...(rows.get(path) ?? []), { time, value }]);
	return {
		name: what,
		media: things.find(({ name }) => name === what).model,
		start: Math.round(start * 1e4) / 1e4,
		seconds: Math.round(duration * 1e4) / 1e4,
		params: { modelPlacement: "file", modelScale: Math.round(scale * 1e5) / 1e5, "transform.castShadow": true },
		acted: Object.fromEntries([...rows].map(([path, all]) => [path, rowsOfClip(all, 0, duration)])),
	};
}

/** The clips a frame shows, also both of a cut. */
const layersOf = ({ items }) => items.flatMap((item) => (item.kind === "transition" ? [item.from, item.to] : item.kind === "layer" ? [item.layer] : []));

/** Where the camera of a frame is, in units. */
function eyeOf(frame, unit) {
	const layer = layersOf(frame).find((each) => isTool(each) && each.name === "camera3d");
	const camera = layer ? cameraOf(layer, layer.motion?.[0] ?? layer.look, unit) : REST_CAMERA;
	const way = towardCamera(camera);
	return [
		camera.target.x * unit + way[0] * camera.distance,
		-camera.target.y * unit + way[1] * camera.distance,
		camera.target.z * unit + way[2] * camera.distance,
	];
}

/** What a clip shows as it begins and where that is; null when it is not seen. */
async function seenAt(look, { id, startTime }) {
	const frame = look.frame(startTime / SECOND);
	const layer = layersOf(frame).find((each) => each.clip === id);
	if (!layer) return null;
	const place = placeOf(layer.motion[0] ?? layer.look, false);
	if (!isModel(layer)) return { place };
	const { width, height } = frame;
	const settings = modelOf(layer.settings.all());
	return { place, settings, canvas: { width, height }, unit: look.unit, ...(await look.file(layer.name)) };
}

/** How a model stands there: its clip, what brings its file into the scene, and where its parts are. */
function standing({ model, settings, place, canvas, unit }, clip) {
	// Whoever acts already sways a little from the first moment on; where they stand is in the settings of the clip.
	const own = (path, now, off) => {
		const said = clip.params?.[path];
		return isActed(clip, path) && typeof said === "number" && Math.abs(said - now) < off ? said : now;
	};
	const near = 0.6 / unit;
	const at = {
		...place,
		x: own("transform.positionX", place.x, near),
		y: own("transform.positionY", place.y, near),
		z: own("transform.positionZ", place.z, near),
		turnY: own("transform.rotateY", place.turnY, 15),
	};
	// Its own animations would move the bones too, so they do not count.
	const holder = standModel(pose({ ...model, mixer: null }, settings, 0), at, settings, canvas, unit);
	holder.updateMatrixWorld(true);
	const matrix = fileMatrix(model);
	const places = new Map([...model.parts].map(([name, part]) => [name, new THREE.Vector3().setFromMatrixPosition(part.object.matrixWorld).toArray()]));
	holder.clear();
	return { at, matrix, partAt: (name) => places.get(name) };
}

const isActed = ({ animations }, path) => !!animations?.[path]?.keys?.some(({ id }) => String(id).endsWith(":act"));

/** Where whoever acts can stand in a model that is a place, as its file tells it (a building does): what is no place is left out. */
function spotsIn({ nodes = [] }) {
	const { spots } = nodes.find(({ extras }) => extras?.place)?.extras.place ?? {};
	const are = (place, axes) => axes.every((axis) => Number.isFinite(place?.[axis]));
	return Object.fromEntries(Object.entries(spots ?? {}).filter(([, spot]) => are(spot, ["x", "z"]) && (spot.turned === undefined || are(spot, ["turned"])) && (spot.looks === undefined || are(spot.looks, ["x", "y", "z"]))));
}

/** The box of a model in its file, its places, and the boxes of its named parts. */
function boxesOf(bytes, withParts) {
	const { from, to } = glbJsonRange(bytes);
	const json = JSON.parse(new TextDecoder().decode(bytes.subarray(from, to)));
	return { box: spaceOf(bytes, to, json, worldsOf(json)), spots: spotsIn(json), read: (grown) => readPlace(bytes, grown), ...(withParts && { parts: partsOf(bytes) }) };
}
