// The script of an acting scene, read: who does what, with which arm, to whom, from when to when. Everything wrong with
// it is told at once, each with what to send instead. Times are seconds of the scene.

import { FEELING_NAMES, readFace } from "./faces.js";
import { GESTURE_NAMES, gesture } from "./gestures.js";
import { HAND_NAMES } from "./hands.js";
import { gestureOfMove, readMoves } from "./moves.js";
import { partNamed } from "./named-parts.js";
import { PROPS } from "./props.js";
import { timeLines } from "./said.js";
import { HIT_LANDS, HIT_ROOM, hasScreen, insertLength, isTogether, SHOWS_BOTH, TOGETHER, TOGETHER_NAMES } from "./together.js";
import { nearest } from "./words.js";

const GOES = ["walk", "run"];
const ACTIONS = [...GESTURE_NAMES, ...TOGETHER_NAMES, ...GOES, "turn", "take-out", "put-away", "feel"];
/** Where one looks, in degrees from the camera of the scene: above 0 to the right of the picture. */
export const HEADINGS = { camera: 0, left: -75, right: 75, "half-left": -45, "half-right": 45, back: 180 };
const FACES = Object.keys(HEADINGS);
/** Whoever speaks without being seen. */
export const NARRATOR = "narrator";
/** People act for this long at most, in seconds. */
export const MOST_SECONDS = 600;
export const BOTH = ["R", "L"];

const FIELDS = {
	line: ["who", "says", "from", "to"],
	character: ["name", "holds", "face", "faces", "sits", "parts"],
	action: ["who", "do", "at", "when", "until", "to", "faces", "what", "face", "hand", "side", "strength", "speed", "tries", "back", "text", "sound"],
};

const isObject = (value) => !!value && typeof value === "object" && !Array.isArray(value);
/** A name as the list has it, however it is written. */
const named = (value, list) => (typeof value === "string" ? (list.find((each) => each.toLowerCase() === value.toLowerCase()) ?? value) : value);

/**
 * The script as `play` takes it, and what is wrong with it. `names`: everybody who acts; `heard`: the words that are
 * said, each `{ text, start, end }`; `ground`: the stage; `length`: of the scene; `figures`: the characters by name;
 * `things`: the names of what can be taken into a hand beside the usual ones; `bySaid`: whether the time of an action
 * was given as words.
 */
export function readScript(
	{ actions, lines, characters, moves: ownMoves, alive = 1 },
	{ names, heard = [], ground, length, figures, things = [], bySaid = () => false },
) {
	const { moves, problems } = readMoves(ownMoves, ACTIONS);
	const holdable = [...PROPS, ...things];
	const spots = ground.spots;
	const stands = Object.keys(ground.points);
	const partsOf = (thing) => Object.keys(ground.points[thing]?.parts ?? {});

	const pick = (value, list, label) => {
		if (list.includes(value)) return value;
		const near = value === undefined ? undefined : nearest(String(value), list);
		const what = value === undefined ? "missing" : `no ${JSON.stringify(value)}${near ? ` (did you mean ${near}?)` : ""}`;
		problems.push(`${label}: ${what}. Pick one of ${list.join(", ")}`);
		return undefined;
	};
	const objects = (value, fields, label) => {
		if (value === undefined) return [];
		if (!Array.isArray(value)) problems.push(`${label}: a list of {${fields.join(", ")}}`);
		return (Array.isArray(value) ? value : []).flatMap((raw, i) => {
			if (!isObject(raw)) {
				problems.push(`${label}[${i}]: an object {${fields.join(", ")}}`);
				return [];
			}
			for (const key of Object.keys(raw)) if (!fields.includes(key)) problems.push(`${label}[${i}] has no ${key}: it takes ${fields.join(", ")}`);
			return [raw];
		});
	};
	const faceOf = (value, who, label) => {
		if (value === undefined) return undefined;
		const read = readFace(value, wardrobeOf(figures.get(who)), label);
		if ("problem" in read) problems.push(read.problem);
		return read.face;
	};
	/** How a gesture is asked for: with which arm, how strongly and how fast. */
	const mannerOf = ({ side, strength, speed }, where, what, isGesture) => {
		if (side === undefined && strength === undefined && speed === undefined) return undefined;
		// They do it with the right hand anyway.
		if (!isGesture && side === "right" && strength === undefined && speed === undefined) return undefined;
		if (!isGesture) {
			problems.push(
				`${where}: side, strength and speed are for gestures; ${what} ${GOES.includes(what) ? "takes until: the sooner, the faster" : "does not take them"}`,
			);
			return undefined;
		}
		const arm = side === undefined ? undefined : pick(side, ["left", "right"], `${where}.side`);
		const within = (value, least, most) => typeof value === "number" && value >= least && value <= most;
		if (strength !== undefined && !within(strength, 0.2, 2)) problems.push(`${where}.strength: 0.2 (hardly seen) to 2 (overdone), 1 when left out`);
		if (speed !== undefined && !within(speed, 0.25, 3)) problems.push(`${where}.speed: 0.25 (slow) to 3 (quick), 1 when left out`);
		return { ...(arm && { side: arm }), ...(within(strength, 0.2, 2) && { strength }), ...(within(speed, 0.25, 3) && { speed }) };
	};
	/** How long something takes that is done, unless it is said. */
	const lengthOf = (what, tries, speed = 1) => {
		if (what === "walk") return 1.2;
		if (what === "run") return 0.8;
		if (["turn", "take-out", "put-away", "feel"].includes(what)) return 0.3;
		if (what === "insert") return insertLength(tries);
		if (what === "show" && tries) return SHOWS_BOTH;
		if (isTogether(what)) return TOGETHER[what].length;
		return (Object.hasOwn(moves, what) ? gestureOfMove(moves[what]) : gesture(what)).length / speed;
	};

	const given = objects(lines, FIELDS.line, "lines").flatMap((raw, i) => {
		const who = pick(raw.who, [...names, NARRATOR], `lines[${i}].who`);
		for (const key of ["from", "to"]) if (raw[key] !== undefined && typeof raw[key] !== "number") problems.push(`lines[${i}].${key}: seconds, as a number`);
		if (raw.says !== undefined && typeof raw.says !== "string") problems.push(`lines[${i}].says: the words, as text`);
		return who
			? [
					{
						who,
						...(typeof raw.says === "string" && { says: raw.says }),
						...(typeof raw.from === "number" && { from: raw.from }),
						...(typeof raw.to === "number" && { to: raw.to }),
					},
				]
			: [];
	});
	const spoken = given.length ? timeLines(given, heard, length, names) : { lines: [], problems: [] };
	problems.push(...spoken.problems);

	const cast = names.map((who) => {
		const { holds: asked, face, faces } = characters?.find(({ name }) => name === who) ?? {};
		const label = `characters ${who}`;
		const holds = asked === undefined || asked === null ? undefined : pick(named(asked, holdable), holdable, `${label}.holds`);
		const looks = faces === undefined ? undefined : pick(faces, [...FACES, ...names.filter((name) => name !== who)], `${label}.faces`);
		const worn = faceOf(face, who, `${label}.face`);
		return { who, at: who, ...(looks && { faces: looks }), ...(holds && { holds }), ...(worn && { face: worn }) };
	});
	cast.forEach(({ holds }, at) => {
		const other = holds && things.includes(holds) && cast.slice(0, at).find((each) => each.holds === holds);
		if (other) problems.push(`characters: there is one ${holds}, and ${other.who} holds it already`);
	});

	const inScene = (value, where) => {
		if (typeof value === "number" && value >= 0 && value <= length + 0.05) return value;
		problems.push(`${where}: a second of the scene, from 0 to ${length.toFixed(1)}`);
		return undefined;
	};
	const asked = objects(actions, FIELDS.action, "actions").flatMap((each, i) => {
		const where = `actions[${i}]`;
		const who = pick(each.who, names, `${where}.who`);
		const what = pick(each.do, [...ACTIONS, ...Object.keys(moves)], `${where}.do`);
		const when = each.when === undefined ? 0 : inScene(each.when, `${where}.when`);
		const until = each.until === undefined ? undefined : inScene(each.until, `${where}.until`);
		if (!who || !what || when === undefined) return [];
		const goes = GOES.includes(what);
		const spot = goes ? pick(each.to, Object.keys(spots), `${where}.to`) : undefined;
		if (goes && spot === undefined) return [];
		// Whom or what it is done to: at, or to as one says of an offer.
		const isAimed = isTogether(what) || what === "point";
		const aim = each.at ?? (isAimed ? each.to : undefined);
		if (!goes && !isAimed && each.to !== undefined) problems.push(`${where}.to: only for walk and run; use until for an end`);
		// Somebody waves at a person, or laughs at one: that is the way they turn meanwhile.
		const towards = !isAimed && !goes && what !== "take-out" && each.faces === undefined && typeof each.at === "string" ? [...FACES, ...names].find((name) => name !== who && name.toLowerCase() === each.at.toLowerCase()) : undefined;
		if (!isAimed && each.at !== undefined && what !== "take-out" && !towards) problems.push(`${where}.at: only for ${[...TOGETHER_NAMES, "point"].join(", ")}`);
		const faces = each.faces === undefined ? towards : pick(each.faces, [...FACES, ...names.filter((name) => name !== who)], `${where}.faces`);
		if (what === "turn" && !faces) {
			if (each.faces === undefined) problems.push(`${where}.faces: whom or where they turn to`);
			return [];
		}
		const prop = what === "take-out" ? pick(named(each.what, holdable), holdable, `${where}.what`) : undefined;
		if (what === "take-out" && !prop) {
			if (each.what !== undefined) problems.push(`${problems.pop()}, or send its file: "things": [{"name": ${JSON.stringify(String(each.what))}, "media": "…", "size": 0.3}]`);
			return [];
		}
		const face = faceOf(each.face, who, `${where}.face`);
		if (what === "feel" && !face) {
			if (each.face === undefined) problems.push(`${where}.face: what the face says. Pick one of ${FEELING_NAMES.join(", ")}`);
			return [];
		}
		const own = Object.hasOwn(moves, what) ? gestureOfMove(moves[what]) : undefined;
		const manner = mannerOf(each, where, what, !!own || GESTURE_NAMES.includes(what));
		const hand = each.hand === undefined ? undefined : pick(each.hand, HAND_NAMES, `${where}.hand`);
		if (each.tries !== undefined && what !== "insert") problems.push(`${where}.tries: only for insert`);
		const tries = what === "insert" ? [1, 2, 3, 4].find((many) => many === each.tries) : undefined;
		if (what === "insert" && each.tries !== undefined && !tries) problems.push(`${where}.tries: how often it is pushed until it goes in, 1 to 4`);
		if (each.back !== undefined && (what !== "show" || typeof each.back !== "boolean"))
			problems.push(`${where}.back: only for show, true to turn its back to them too`);
		const isRound = what === "show" && each.back === true;
		const lasts = lengthOf(what, isRound ? 1 : tries, manner?.speed);
		// A gesture is seen a little before its word is heard; a hit lands on it.
		const from = what === "hit" ? Math.max(HIT_ROOM, when) - HIT_LANDS : Math.max(0, when - (bySaid(i) ? 0.1 : 0));
		const to = Math.min(length, until ?? from + lasts);
		const wrong =
			what === "hit" && each.when !== undefined && when < HIT_ROOM
				? `a hit needs ${HIT_ROOM} s before it lands, for the step up and the fist. Give it a when of ${HIT_ROOM} or later`
				: what === "hit" && to - from < HIT_LANDS + 0.25
					? `a hit takes 0.5 s, half of it before it lands, and the scene ends at ${length.toFixed(1)} s. Give it an earlier when`
					: until !== undefined && until <= when
						? "until is after when"
						: to - from < 0.15
							? `no time is left in the scene, which ends at ${length.toFixed(1)} s`
							: ["give", "take", "insert"].includes(what) && to - from < 0.75
								? `${what} needs 0.8 s, and the scene ends at ${length.toFixed(1)} s. Start earlier`
								: undefined;
		if (wrong) {
			problems.push(`${where}: ${wrong}`);
			return [];
		}
		const action = {
			who,
			do: what,
			from,
			to,
			...(spot && { spot }),
			...(faces && { faces }),
			...(prop && { what: prop }),
			...(face && { face }),
			...(until !== undefined && { ends: true }),
			...(manner && { manner }),
			...(own && { own }),
			...(hand && { hand }),
			...(tries && { tries }),
			...(isRound && { back: true }),
			arms: armsOf(what, own, manner?.side),
			label: where,
		};
		return [{ action, aim: isAimed ? aim : undefined, using: named(each.what, holdable) }];
	});
	asked.sort((a, b) => a.action.from - b.action.from);
	// Whoever first does something with a thing that nobody took out has it from the beginning.
	for (const person of cast) {
		const first = asked.find(({ action, using }) => action.who === person.who && (action.do === "take" || using));
		const what = first && !["take", "take-out"].includes(first.action.do) && holdable.includes(first.using) ? first.using : undefined;
		const isElsewhere =
			cast.some(({ holds }) => holds === what) || stands.includes(what) || asked.slice(0, asked.indexOf(first)).some(({ action }) => action.do === "take-out" && action.what === what);
		if (what && !person.holds && (!isElsewhere || PROPS.includes(what))) person.holds = what;
	}

	// Who holds what changes along the way, so what each is done to is found in the order they happen.
	const held = new Map(cast.map(({ who, holds }) => [who, holds]));
	const known = { here: names, held, passed: new Map(), inside: new Map(), partsOf, spots, stands, holdable, last: length };
	const busy = new Map();
	const done = asked.flatMap(({ action, aim }) => {
		const found = aimAction(action, aim, { ...known, eye: ground.eye(action.from), time: action.from });
		if ("done" in found) return action.face ? [{ ...action, do: "feel", arms: [] }] : [];
		if ("problem" in found) {
			problems.push(`${action.label}${found.problem}`);
			return [];
		}
		// Whose right hand is full waves and points with the left one.
		if ((action.do === "wave" || action.do === "point") && !action.manner?.side && held.get(action.who))
			Object.assign(found.action, { manner: { ...action.manner, side: "left" }, arms: ["L"] });
		for (const who of found.hands) {
			const mine = who === action.who ? found.action.arms : BOTH;
			const before = mine.map((arm) => busy.get(`${who} ${arm}`)).find((each) => each && action.from < each.to - 0.05);
			// How long that one takes was not asked for: it makes room, as an offer does when it is taken.
			if (before && !before.ends && before.do !== "give" && before.do !== "take" && action.from - before.from >= 0.6) before.to = action.from;
			// What changes hands is there first; the next thing done with it waits that moment.
			else if (before && !before.ends && action.from - before.from >= 0.5 && found.action.to - before.to >= 0.5) found.action.from = before.to;
			else if (before)
				problems.push(
					`${action.label}: ${who} still does ${before.do} until ${before.to.toFixed(1)} s${before.arms.length + mine.length < 4 ? " with that arm. Give one of them the other side, start" : ". Start"} later, or give that an until`,
				);
			for (const arm of mine) busy.set(`${who} ${arm}`, found.action);
		}
		return [found.action];
	});
	const isLively = typeof alive === "number" && alive >= 0 && alive <= 2;
	if (!isLively) problems.push("alive: 0 (still between actions) to 2 (restless), 1 when left out");
	return { script: { cast, actions: done, lines: spoken.lines, length, alive: isLively ? alive : 1 }, problems };
}

/** The arms an action needs, so that two things at once can be done with one each. */
function armsOf(name, own, side) {
	const flip = (arms) => (side === "left" ? arms.map((arm) => (arm === "R" ? "L" : "R")) : arms);
	if (own) return flip(own.arms);
	if (name === "take-out" || name === "put-away" || (isTogether(name) && TOGETHER[name].hands)) return BOTH;
	const known = GESTURE_NAMES.includes(name) ? gesture(name) : undefined;
	return !known?.hands ? [] : known.arm ? flip(["R"]) : BOTH;
}
/** A pose it leaves behind, until its arms do something else. */
export const staysPut = ({ do: what, own, ends }) =>
	what !== "relax" &&
	!(ends && !isTogether(what)) &&
	(own ? own.stays === true : isTogether(what) ? "stays" in TOGETHER[what] : GESTURE_NAMES.includes(what) && gesture(what).stays === true);
/** What each character ever holds: the parts its model needs. */
export function propsUsed({ cast, actions }) {
	const used = new Map();
	const add = (who, prop) => {
		if (prop) used.set(who, (used.get(who) ?? new Set()).add(prop));
	};
	for (const { who, holds } of cast) add(who, holds);
	for (const { who, do: does, what, at } of actions) {
		add(who, what);
		if ((does === "give" || does === "take") && at && "who" in at) add(at.who, what);
	}
	return new Map([...used].map(([who, props]) => [who, PROPS.filter((prop) => props.has(prop))]));
}

/** The mouths a character has for feelings, and the rest it can put on its face. */
export const wardrobeOf = (own) => ({
	mouths: [...own.joints].flatMap((name) => (name.startsWith("Mouth_") && name !== own.rest ? [name.slice(6)] : [])),
	...(own.rest && { rest: own.rest }),
	...(own.stickers && { stickers: own.stickers }),
});

/** So many parts are listed when one is not found. */
const MOST_PARTS = 40;

/** Nobody bends down for a thing. */
const picksUp = (what) => `: ${what} stands in the scene, and nobody can pick it up there`;

/** What an action is done to, and with: `held` follows who holds what. Left out, it is the only other person there. */
function aimAction(action, aim, known) {
	// Taken out of the machine it was put into, as anybody would say it.
	const { inside, stands } = known,
		put = action.do === "take-out" ? inside.get(action.what) : undefined;
	return put && stands.includes(put.name)
		? aimed({ ...action, do: "take", arms: armsOf("take", undefined, undefined) }, put.at, known)
		: aimed(action, aim, known);
}

/** The action that puts something into somebody's hand, as it is sent. */
const takesOut = (who, holdable) => `Send ${JSON.stringify({ who, do: "take-out", what: holdable.length > PROPS.length ? holdable.at(-1) : PROPS[0], when: 0.5 })} before it`;

function aimed(action, aim, { here, held, passed, inside, partsOf, spots, eye, stands, holdable, time, last }) {
	const { who, do: what } = action,
		mine = held.get(who),
		others = here.filter((name) => name !== who),
		at = time.toFixed(1);
	if (what === "take-out") {
		const other =
			!PROPS.includes(action.what) &&
			([...held].find(([name, thing]) => name !== who && thing === action.what)?.[0] ?? (stands.includes(action.what) ? "the scene" : undefined));
		if (other) return { problem: other === "the scene" ? picksUp(action.what) : `: there is one ${action.what}, and ${other} has it at ${time.toFixed(1)} s` };
		held.set(who, action.what);
	}
	if (what === "take-out" || what === "put-away") passed.delete(who);
	if (what === "put-away") held.set(who, undefined);
	if (what === "type" && hasScreen(mine)) return { action: { ...action, what: mine }, hands: [who] };
	if (!isTogether(what) && what !== "point") return { action, hands: [who] };
	const lacks = `: ${who} holds nothing at ${at} s. ${takesOut(who, holdable)}`;
	if (what === "show") {
		const to = aim === undefined ? "camera" : [...others, "camera"].find((each) => each.toLowerCase() === String(aim).toLowerCase());
		if (!mine) return { problem: lacks };
		if (!to) return { problem: `.at: nobody called ${JSON.stringify(aim)} is there to show it to. Pick one of ${[...others, "camera"].join(", ")}` };
		return { action: { ...action, what: mine, at: to === "camera" ? eye : { who: to } }, hands: [who] };
	}
	if (what === "check") return mine ? { action: { ...action, what: mine }, hands: [who] } : { problem: lacks };
	const things = [...held].flatMap(([, thing]) => thing ?? []),
		exchange = what === "offer" || what === "give" || what === "take";
	const there = stands;
	if (what === "insert" && !mine) return { problem: lacks };
	if (what === "insert" && !there.length) return { problem: ": nothing stands in this scene to put it into. Put it into the scene first" };
	const thing3 =
		what === "take"
			? [...inside].find(([, put]) =>
					aim === undefined
						? !others.length
						: [put.name, put.at].some((each) => each.toLowerCase() === String(aim).toLowerCase()) ||
							(String(aim).includes(".") && String(aim).split(".")[0].toLowerCase() === put.name.toLowerCase()),
				)
			: undefined;
	if (thing3) {
		if (mine) return { problem: `: ${who} already holds the ${mine}. They put-away first` };
		// It takes longer than what somebody takes out of a pocket.
		const ends = Math.max(action.to, action.from + 0.9);
		if (ends > last + 0.05) return { problem: `: take needs 0.9 s, and the scene ends at ${(time - action.from + last).toFixed(1)} s. Start earlier` };
		inside.delete(thing3[0]);
		held.set(who, thing3[0]);
		passed.delete(who);
		const [name, part] = [thing3[1].name, thing3[1].at.slice(thing3[1].name.length + 1)],
			spot = spots[name];
		return {
			action: { ...action, to: Math.min(last, ends), what: thing3[0], at: { x: spot?.x ?? 0, y: 1, z: spot?.z ?? 0, thing: name, ...(part && { part }) } },
			hands: [who],
		};
	}
	const list =
		exchange || what === "hit"
			? others
			: what === "insert"
				? there
				: what === "tap"
					? [...others, ...things, ...there]
					: [...others, ...things, ...there, ...Object.keys(spots), "camera"];
	if (aim === undefined) {
		if (what === "point") return { action, hands: [who] };
		aim =
			what === "insert"
				? there.length === 1
					? there[0]
					: undefined
				: what === "tap"
					? (things[0] ?? there[0] ?? (others.length === 1 ? others[0] : undefined))
					: others.length === 1
						? others[0]
						: undefined;
	}
	const among = (wanted) => list.find((each) => each === wanted) ?? list.find((each) => each.toLowerCase() === String(wanted).toLowerCase());
	// Machine.Slot: a part of what stands there.
	const [, whole, asked] = /^([^.]+)\.(.+)$/.exec(among(aim) ? "" : String(aim)) ?? [],
		base = whole === undefined ? undefined : there.find((each) => each === among(whole)),
		name = base ?? among(aim);
	const names = base ? partsOf(base) : [],
		part = base ? partNamed(names, asked) : undefined;
	if (base && !part)
		return {
			problem: `.at: ${
				names.length
					? `${base} has no part ${JSON.stringify(asked)}, or several. Pick one of ${names
							.slice(0, MOST_PARTS)
							.map((each) => `${base}.${each}`)
							.join(", ")}${names.length > MOST_PARTS ? " …" : ""}`
					: `the file of ${base} names no parts; use ${base} alone`
			}`,
		};
	if (!name) {
		const prop = holdable.find((each) => each === named(aim, holdable)),
			empty = what === "take" ? there.find((each) => String(aim).split(".")[0].toLowerCase() === each.toLowerCase()) : undefined;
		if (empty)
			return {
				problem: String(aim).includes(".")
					? `: nothing was put into ${empty} before ${at} s. insert puts what they hold into it`
					: `${picksUp(empty)}. And nothing was put into it before ${at} s`,
			};
		return {
			problem: `.at: ${aim === undefined ? "missing" : prop && !exchange ? `nobody holds a ${prop} at ${at} s` : `no ${JSON.stringify(aim)}`}. ${list.length ? `Pick one of ${[...new Set(list)].join(", ")}` : "Nobody else is in this scene"}`,
		};
	}
	if (exchange) {
		const [giver, taker] = what === "take" ? [name, who] : [who, name],
			thing = held.get(giver);
		// Taken by the one who was just given it, or the other way round: the same thing told from both sides.
		if (!thing && what !== "offer" && held.get(taker) && passed.get(taker) === giver) return { done: true };
		if (!thing) return { problem: what === "take" ? `: ${name} holds nothing at ${at} s to take. ${takesOut(name, holdable)}` : lacks };
		if (what !== "offer") {
			if (held.get(taker)) return { problem: `: ${taker} already holds the ${held.get(taker)}. They put-away first` };
			held.set(giver, undefined);
			held.set(taker, thing);
			passed.set(taker, giver);
			passed.delete(giver);
		}
		return { action: { ...action, at: { who: name }, what: thing }, hands: what === "offer" ? [who] : [who, name] };
	}
	const isThing = stands.includes(name);
	if (what === "insert") {
		held.set(who, undefined);
		passed.delete(who);
		inside.set(mine, { name, at: part ? `${name}.${part}` : name });
	}
	if (isThing)
		return {
			action: {
				...action,
				...(what === "insert" && { what: mine }),
				at: { x: spots[name]?.x ?? 0, y: 1, z: spots[name]?.z ?? 0, thing: name, ...(part && { part }) },
			},
			hands: [who],
		};
	const spot = spots[name],
		thing = things.find((each) => each === name),
		holder = [...held].filter(([, each]) => each === thing).map(([each]) => each);
	// Of several, somebody else's: that is what one looks at.
	const target = here.includes(name)
		? { who: name, ...(what === "lean-in" && hasScreen(held.get(name)) && { what: held.get(name) }) }
		: thing
			? { who: holder.find((each) => each !== who) ?? who, what: thing }
			: name === "camera"
				? eye
				: (spot.looks ?? { x: spot.x, y: 1, z: spot.z });
	return { action: { ...action, at: target }, hands: [who] };
}
