// A scene that is acted: who does what and when goes to the bodies in the order it happens, and then every body has a
// place and a pose on each frame.

import { Body, CARRY, RATE, SIT } from "./body.js";
import { keepApart } from "./apart.js";
import { carried } from "./carry.js";
import { handleIn } from "./closing.js";
import { changesOf, eyes, FELT, wear } from "./faces.js";
import { legsOf } from "./feet.js";
import { gesture, mouth, speak } from "./gestures.js";
import { around, grip, hasFingers, moveFingers, pinching, TRAY } from "./hands.js";
import { inManner } from "./moves.js";
import { pinchAround } from "./pinch.js";
import { propSpace, solidsIn } from "./props.js";
import { BOTH, HEADINGS, propsUsed, staysPut, wardrobeOf } from "./read.js";
import { size, turned, turnOf } from "./rig.js";
import { actTogether, apartOf, isProp, isTogether, pinches, pointAt, showThin, thickOf, turnOver, typeOn } from "./together.js";

/** A part a face of stickers has beside its joints: an eye, one of its looks, the pupil of that look, something extra. */
const STICKER_PART = /^(Eye[RL](_\w+)?|Pupil[RL]_\w+|Extra_\w+)$/;
/** How bent a wrist may be, in degrees, before another place to stand is tried, and how many are. */
const EASY = 22;
const STANCES = 8;

/** As on a stage: whoever looks to the side is turned a little to the viewer, so the face is seen. */
const cheat = (heading, most) => (Math.abs(heading) > most && Math.abs(heading) < 125 ? Math.sign(heading) * most : heading);

/**
 * The keyframes of everybody in a script (read.js) on a stage (stage.js): `people` by name with `keys`, each `{ path, time,
 * value, interpolation }` with times from the start of the scene and places in pixels; and `notes`, what does not look as it
 * was asked for. `carried`: a clip for each time one of the `things` is in a hand (carry.js). `pixels`: a unit of the scene in pixels; `figures` and `things`: by name.
 */
export function play(script, { ground, figures, things, pixels }) {
	// What stands there is touched and looked at where its front is.
	const actions = script.actions.map((action) => {
		const whole = action.at && "thing" in action.at ? ground.points[action.at.thing] : undefined;
		if (!whole) return action;
		const { x, y, z, front } = whole.parts?.[action.at.part] ?? whole;
		return { ...action, at: { x, y, z, front } };
	});
	script = { ...script, actions };
	const picks = new Map();
	// How an arm does where one stands is only known when all have moved: where it is strained they stand somewhere else.
	const strainsOf = () => new Map([...move(script, { ground, figures, things, picks, isTrial: true }).strains].map(([label, strain]) => [label, strain()]));
	const uses = script.actions.some(({ do: does }) => does === "insert" || does === "take");
	for (const [label, first] of uses ? strainsOf() : []) {
		let least = first;
		let best = 0;
		for (let pick = 1; pick <= STANCES && least > EASY; pick++) {
			picks.set(label, pick);
			const now = strainsOf().get(label) ?? first;
			if (now < least - 4) [least, best] = [now, pick];
		}
		picks.set(label, best);
	}
	const { stage, notes, worn } = move(script, { ground, figures, things, picks, isTrial: false });
	const props = propsUsed(script);
	const people = new Map();
	[...stage].forEach(([name, { body }], order) => {
		const own = figures.get(name);
		eyes(body, order * 1.3, own, worn.get(name));
		const has = (path) => {
			if (path.startsWith("thing.")) return false;
			const part = /^part\.([^.]+)/.exec(path)?.[1];
			return !part || own.joints.has(part) || (!!own.stickers && STICKER_PART.test(part)) || (own.joints.has("HandR") && !!props.get(name)?.includes(part));
		};
		people.set(name, {
			keys: body.keyframes(pixels * ground.scale, ground.where).filter(({ path }) => has(path)),
			// A hit stands still from the frame it lands on, and everything goes on after.
			still: body.frozen.flatMap(({ at, frames }) => [at, at + frames, at + frames + 1]).map((frame) => frame / RATE),
		});
	});
	const carries = things.size
		? carried([...stage.values()], script.length, pixels * ground.scale, (what) => things.get(what), { ...ground.where, scale: ground.scale })
		: [];
	return { people, carried: carries, notes };
}

/** Moves everybody. A trial is only about how the arms do, without fingers and faces. */
function move({ cast, actions, lines, length, alive }, { ground, figures, things, picks, isTrial }) {
	const notes = [];
	const strains = new Map();
	const props = propsUsed({ cast, actions });
	const space = (what) => (isProp(what) ? propSpace(what) : things.get(what).space);
	const ownOf = (what) => things.get(what);
	const stage = new Map(),
		reaches = [];
	const spotOf = (name) => ground.spots[name],
		headOf = (who) => figures.get(who).head;
	const heading = (who, faces, at) => {
		if (Object.hasOwn(HEADINGS, faces)) return HEADINGS[faces];
		const from = at(who),
			to = at(faces);
		return cheat(Math.round((Math.atan2(to.x - from.x, to.z - from.z) * 180) / Math.PI), 72);
	};
	for (const [order, { who, at, faces, holds }] of cast.entries()) {
		const spot = spotOf(at);
		const turned = faces ? heading(who, faces, (name) => spotOf(name)) : spot.turned;
		const own = figures.get(who),
			low = [{ from: 0, low: spot.sit === true }];
		const body = new Body(length, { x: spot.x, z: spot.z, y: spot.y, turned }, { ...(spot.sit && SIT), ...(holds && CARRY) }, order * 2.3, {
			rig: own.rig,
			legs: own.legs ?? legsOf(own.hips),
			skull: own.skull,
			alive,
			floorAt: ground.floorAt,
		});
		// What they take out later is not seen before.
		for (const prop of props.get(who) ?? []) body.set(`part.${prop}.visible`, -1, prop === holds);
		stage.set(who, {
			body,
			head: own.head,
			holds,
			low,
			space,
			own: ownOf,
			over: new Map(),
			held: [{ from: 0, what: holds }],
			puts: [],
			pulls: [],
			grips: [],
			lines: [],
			sits: (time) => low.reduce((sits, step) => (step.from <= time ? step.low : sits), false),
		});
	}

	const here = (name) => stage.get(name).body;
	const speaks = lines.filter(({ who }) => stage.has(who));
	const doing = (who, from, to) => actions.filter((action) => action.who === who && action.from < to - 0.05 && action.to > from + 0.05);
	// Everything in the order it happens, as a gesture ends in the pose the ones before it left.
	const events = [];
	for (const { who, from, to, words } of speaks)
		events.push({
			at: from,
			run: () => {
				const { body, holds, low } = stage.get(who),
					loud = doing(who, from, to).some((action) => action.do === "shout");
				const acts = doing(who, from, to).some((action) => action.arms.length > 0),
					head = doing(who, from, to).some((action) => action.own || ["nod", "shake-head", "laugh", "shout", "angry"].includes(action.do));
				if (!head)
					speak(
						body,
						words.map(({ start }) => start),
						Math.min(length, to + 0.15),
						{ hands: !acts && !holds && !low.at(-1)?.low && !stays(who, from) },
					);
				mouth(body, words, loud);
				for (const [name, { body: other }] of stage) {
					if (name === who || other.looksAt(from, to) || doing(name, from, to).some((action) => action.do !== "sit")) continue;
					// Whoever listens looks at who speaks, but not so far that the viewer sees only an ear.
					const me = other.placeAt(from),
						them = body.placeAt(from),
						away = (Math.atan2(them.x - me.x, them.z - me.z) * 180) / Math.PI - other.headingAt(from);
					other.pose(from + 0.12, { head: [2, Math.max(-14, Math.min(14, ((((away + 180) % 360) + 360) % 360) - 180)), 2] });
					other.back(Math.min(length, to + 0.1), "head");
				}
			},
		});
	const stays = (who, from) =>
		BOTH.some((arm) => {
			const last = actions.filter((action) => action.who === who && action.from <= from && action.arms.includes(arm)).at(-1);
			return !!last && staysPut(last);
		});
	const involves = (action, who) =>
		action.who === who || ((action.do === "give" || action.do === "take") && !!action.at && "who" in action.at && action.at.who === who);
	const hold = (who, time, what) => {
		const mine = stage.get(who);
		mine.holds = what;
		mine.held.push({ from: time, what });
		for (const prop of props.get(who) ?? []) mine.body.set(`part.${prop}.visible`, time, prop === what);
	};
	const directed = (action) => ({
		length,
		hold,
		player: (name) => stage.get(name),
		players: () => stage.values(),
		watch: (reach) => {
			reaches.push({ reach, action });
		},
		stance: (strain) => {
			strains.set(action.label, strain);
			return picks.get(action.label) ?? 0;
		},
		face: (who, time, { x, z }, most = 60, least = 14) => {
			const { body, sits } = stage.get(who),
				wanted = cheat(Math.round((Math.atan2(x - body.x, z - body.z) * 180) / Math.PI), most);
			const by = Math.abs(((((wanted - body.turned) % 360) + 540) % 360) - 180);
			// Half a turn takes a while: they set off sooner.
			if (!sits(time) && by > least) body.turn(Math.max(0, time - Math.max(0, by - 70) / 420), wanted);
		},
		free: (who, after) => {
			if (action.ends) return action.to;
			const next = actions.find(
				(each) => each !== action && each.from > after && involves(each, who) && (each.arms.length > 0 || each.do === "walk" || each.do === "run"),
			);
			return next ? Math.min(length, next.from + (next.do === "give" || next.do === "take" ? 0.54 : next.arms.length ? 0.12 : 0)) : length;
		},
	});
	// A pose that would stay ends where it was asked to, before anything that begins then.
	const ending = new Map();
	for (const action of actions)
		if (action.ends && !["sit", "stand", "relax"].includes(action.do) && staysPut({ ...action, ends: undefined }))
			events.push({ at: action.to - 1e-3, run: () => ending.get(action)?.(action.to) });
	for (const action of actions)
		events.push({
			at: action.from,
			run: () => {
				const mine = stage.get(action.who),
					{ body } = mine,
					{ from, to } = action;
				const facing = (faces) => heading(action.who, faces, (name) => ({ x: here(name).x, z: here(name).z }));
				if (action.do === "walk" || action.do === "run") {
					// To somebody: up to them, not into them.
					const them = [...stage].find(([name]) => name === action.spot && name !== action.who)?.[1],
						from2 = Math.hypot(body.x - (them?.body.x ?? 0), body.z - (them?.body.z ?? 0)) || 1,
						near = them ? apartOf(headOf(action.who), headOf(action.spot)) : 0;
					const asked = them
							? { x: them.body.x + ((body.x - them.body.x) * near) / from2, z: them.body.z + ((body.z - them.body.z) * near) / from2 }
							: action.spot === action.who
								? { x: body.start.x, z: body.start.z }
								: spotOf(action.spot),
						others = [...stage].filter(([name]) => name !== action.who),
						target = {
							...asked,
							...others.reduce(
								(spot, [name, { body: other }]) => {
									const near = apartOf(headOf(action.who), headOf(name)),
										apart = Math.hypot(spot.x - other.x, spot.z - other.z);
									return apart < near && apart >= 0.55 && !asked.sit
										? { x: other.x + ((spot.x - other.x) * near) / apart, z: other.z + ((spot.z - other.z) * near) / apart }
										: spot;
								},
								{ x: asked.x, z: asked.z },
							),
						},
						taken = [...stage].find(([name, { body: other }]) => name !== action.who && Math.hypot(other.x - target.x, other.z - target.z) < 0.55);
					if (taken) notes.push(`${action.label}: ${taken[0]} is already at ${action.spot}`);
					if (mine.low.at(-1)?.low) {
						gesture("stand").act(body, from, from + 0.3, [], !!mine.holds);
						mine.low.push({ from, low: false });
					}
					body.turn(from, cheat((Math.atan2(target.x - body.x, target.z - body.z) * 180) / Math.PI, 80));
					body.go(from, to, target.x, target.z, action.do === "run");
					if (action.faces) body.turn(to, facing(action.faces));
					else if (Math.abs(target.x) < 4) body.turn(to, Math.max(-48, Math.min(48, -target.x * 40)));
					if (target.sit) {
						body.settle(to, SIT);
						mine.low.push({ from: to, low: true });
					}
					return;
				}
				if (action.do === "feel") return;
				if (action.do === "turn") {
					body.turn(from, facing(action.faces));
					return;
				}
				if (action.do === "take-out" || action.do === "put-away") {
					if (action.do === "put-away" && !mine.holds) notes.push(`${action.label}: ${action.who} holds nothing`);
					hold(action.who, from + 0.06, action.what);
					turnOver(mine, action.what, Math.max(0, from - 0.5), 0);
					if (action.what) gesture("hold-up").act(body, from, to, [], true);
					else gesture("relax").act(body, from, to, [], false);
					return;
				}
				if (action.do === "type" && action.what) {
					typeOn(directed(action), { ...action, what: action.what });
					return;
				}
				if (isTogether(action.do)) {
					actTogether(directed(action), action.do, action);
					return;
				}
				if ((action.do === "hold-out" || action.do === "hold-up") && !mine.holds && !action.hand)
					notes.push(`${action.label}: ${action.who} holds nothing; let them take-out something first`);
				// Shown to the viewer, when nobody else is there to see it.
				if (action.do === "hold-up" && mine.holds && !action.faces && stage.size === 1 && !mine.sits(from) && Math.abs(body.turned) > 35)
					body.turn(Math.max(0, from - 0.15), Math.sign(body.turned) * 20);
				if (action.do === "hold-out" || action.do === "hold-up") turnOver(mine, mine.holds, from - 0.1, 0);
				// Up there its front looks to the viewer, not to the sky.
				if (action.do === "hold-up" && pinches(mine, mine.holds)) showThin(mine, from, directed(action).free(action.who, from), [0, 0.2, 1], [1, 0, 0]);
				const words = speaks
					.filter(({ who }) => who === action.who)
					.flatMap((line) => line.words)
					.filter(({ start }) => start >= from - 0.1 && start < to)
					.map(({ start }) => start);
				if (action.faces) body.turn(from, facing(action.faces));
				const { speed = 1 } = action.manner ?? {},
					mover = inManner(body, from, action.manner ?? {}),
					of = (time) => from + (time - from) * speed;
				if (action.ends) ending.set(action, mover.undo);
				(action.own ?? gesture(action.do)).act(mover, from, of(to), words.map(of), !!mine.holds);
				if (action.do === "point") pointAt(directed(action), action, action.arms[0]);
				if (action.do === "sit" || action.do === "stand") mine.low.push({ from, low: action.do === "sit" });
			},
		});
	events.sort((a, b) => a.at - b.at).forEach(({ run }) => run());
	for (const [order, [name, { body, held }]] of [...stage].entries()) {
		const own = figures.get(name);
		const asked = actions.find((action) => action.who === name && action.hand);
		if (asked && !hasFingers(own.joints)) notes.push(`${asked.label}: the model of ${name} has no fingers, so nobody sees hand: ${asked.hand}`);
		// What stands on a palm needs it level, whatever the arm does, and a handle lies in fingers that look down.
		for (const [i, { from, what }] of held.entries()) {
			const freely = what && !isProp(what) ? things.get(what).free?.grip : undefined;
			if (freely === "palm" || (freely && body.rig.digits))
				body.carries({
					side: "R",
					from: from - 0.2,
					to: held[i + 1]?.from ?? length,
					way: (frame) => ({ point: turned(turnOf(0, body.headingOn(frame), 0), [0, 0, 1]), palm: [0, freely === "palm" ? 1 : -1, 0] }),
				});
		}
		if (!isTrial)
			moveFingers(body, own.joints, {
				seed: order * 0.7,
				talks: speaks.filter(({ who }) => who === name),
				doing: actions
					.filter((action) => action.who === name && (action.arms.length > 0 || action.do === "run" || action.hand))
					.map((action) => ({
						do: action.do,
						from: action.from,
						to: action.to,
						...(action.hand && { hand: action.hand }),
						arms: action.do === "run" ? BOTH : action.arms.length ? action.arms : ["R"],
						flips: action.manner?.side === "left",
						stays: staysPut(action),
					})),
				grips: stage.get(name).grips,
				held: held.flatMap(({ from, what }, i) =>
					what
						? [
								{
									from,
									to: held[i + 1]?.from ?? length,
									...(pinches(stage.get(name), what)
										? {
												shape: pinching(pinchAround(body.rig.pinch, thickOf(what, space(what)))),
												opens: pinching(pinchAround(body.rig.pinch, thickOf(what, space(what))), 1),
											}
										: {
												shape:
													!isProp(what) && things.get(what).free?.grip === "palm"
														? TRAY
														: body.rig.digits
															? around(body.rig.digits, !isProp(what) && things.get(what).free ? [handleIn(body.rig.digits)] : solidsIn(space(what), body.rig))
															: grip(thickOf(what, space(what)), body.rig.hand),
											}),
								},
							]
						: [],
				),
			});
	}
	const worn = new Map();
	if (!isTrial)
		for (const [name, { body, head }] of stage) {
			const mine = actions.filter(({ who }) => who === name),
				first = cast.find(({ who }) => who === name)?.face;
			// What a gesture shows passes, and a pose that stays shows it for a while; what was asked for stays until the next.
			const passing = mine.flatMap(({ do: does, from, to, face }) =>
				FELT[does] && !face ? [{ from, to: does === "shocked" || does === "head-down" ? Math.min(length, from + 2.2) : to, face: FELT[does] }] : [],
			);
			const felt = changesOf(
				[...(first ? [{ from: 0, face: first }] : []), ...mine.flatMap(({ from, face }) => (face ? [{ from, face }] : []))],
				passing,
				length,
			);
			worn.set(name, wear(body, felt, { ...wardrobeOf(figures.get(name)), talks: body.shows("part.Mouth.positionZ"), head }));
		}
	keepApart([...stage.values()].map(({ body, sits }) => ({ body, stays: sits })));
	if (isTrial) return { stage, strains, notes };
	// Large heads keep further apart than short arms go, and make what is missing look small.
	// A finger is on what it taps or it is not, and on that key and not the next one; a whole hand is as good as there a little before.
	for (const {
		reach: { off = 0, tip },
		action,
	} of reaches)
		if (
			off >
			Math.min(
				(tip ? 0.05 : 0.16) * Math.max(1, stage.get(action.who).head),
				tip && action.at && "size" in action.at ? Math.max(0.015, Number(action.at.size) / 2) : 1,
			)
		)
			notes.push(
				`${action.label}: the ${tip ? "finger" : "hand"} stays ${off.toFixed(tip ? 2 : 1)} short of it${action.at && "who" in action.at && stage.get(action.who).sits(action.from) ? ", as they sit" : ""}; let them stand nearer`,
			);

	return { stage, strains, notes, worn };
}
