// What a face says: brows and a mouth for each feeling, eyes that go ahead of the head and dart about, and blinks. Each
// is written for every kind of face there is (a blocky one, one made elsewhere); the parts a character has not are left out.

import { nearest } from "./words.js";
import { blinks, randomOf } from "./alive.js";

/** How far a mouth or closed eyelids come out of the head, where they wait, to be seen. */
export const FACE_FORWARD = 1 / 16;

const FEELINGS = {
	neutral: { tilt: 0, raise: 0, mouths: [] },
	happy: { tilt: -4, raise: 0.35, mouths: ["Happy", "Grin", "Laugh", "Joy", "Smile", "Nyengir", "Senyum", "Senang", "Tertawa"] },
	sad: { tilt: -16, raise: 0.25, mouths: ["Sad", "Frown", "Cry", "Sedih", "Cemberut"], droops: true, eyes: ["sad"] },
	angry: { tilt: 18, raise: -0.4, mouths: ["Angry", "Mad", "Teeth", "Marah", "Sad", "Frown", "Cemberut"], droops: true, eyes: ["angry"] },
	surprised: { tilt: -3, raise: 1, mouths: ["Surprised", "Shocked", "O", "Oh", "Wow", "Kaget", "Terkejut"], gapes: true, eyes: ["wide"] },
	worried: {
		tilt: -13,
		raise: 0.55,
		mouths: ["Worried", "Nervous", "Afraid", "Fear", "Cemas", "Takut", "Sad", "Frown", "Sedih"],
		droops: true,
		eyes: ["worried", "sad"],
	},
	smug: { tilt: 6, raise: 0.8, one: true, mouths: ["Smug", "Smirk", "Sinis", "Grin", "Nyengir", "Happy"], eyes: ["smug", "sleepy"] },
};

export const FEELING_NAMES = Object.keys(FEELINGS);
const isFeeling = (name) => Object.hasOwn(FEELINGS, name);
/** What gestures look like in the face while they last. */
export const FELT = { angry: "angry", shout: "angry", shocked: "surprised", "head-down": "sad", laugh: "happy", cheer: "happy", jump: "happy" };

const PARTS = ["feeling", "eyes", "eyeR", "eyeL", "brows", "browR", "browL", "mouth", "extra", "look"];
/** Other words for the same, as people say them. */
const ALSO = {
	marah: ["angry"],
	sedih: ["sad"],
	kaget: ["surprised", "wide", "o"],
	belalak: ["wide"],
	cemas: ["worried"],
	senang: ["happy"],
	sinis: ["smug"],
	biasa: ["neutral", "open"],
	kedip: ["closed"],
	wink: ["closed"],
	tutup: ["closed"],
	tertutup: ["closed"],
	merem: ["closed"],
	buka: ["open"],
	ngantuk: ["sleepy"],
	mengantuk: ["sleepy"],
	menganga: ["open"],
	senyum: ["smile"],
	nyengir: ["grin"],
	tertawa: ["laugh"],
	ketawa: ["laugh"],
	teriak: ["shout"],
	datar: ["flat"],
	bingung: ["confused", "worried"],
	cemberut: ["frown", "sad"],
	menangis: ["tears", "cry"],
	nangis: ["tears", "cry"],
	keringat: ["sweat"],
	merona: ["blush"],
	malu: ["blush"],
	gape: ["open"],
	surprised: ["wide", "o"],
	shocked: ["wide", "o"],
	normal: ["open", "neutral"],
	neutral: ["open", "flat"],
};
/** The name on a list that somebody means. */
const meant = (value, list) => {
	const name = String(value)
			.toLowerCase()
			.replace(/^mouth_/, ""),
		find = (want) => list.find((each) => each.toLowerCase() === want);
	return typeof value === "string" ? (list.find((each) => each === value) ?? find(name) ?? ALSO[name]?.flatMap((each) => find(each) ?? [])[0]) : undefined;
};

/** A feeling, a mouth the character has, or a face piece by piece. */
export function readFace(value, wardrobe, label) {
	if (value && typeof value === "object" && !Array.isArray(value)) return readParts(value, wardrobe, label);
	const { mouths } = wardrobe,
		list = [...FEELING_NAMES, ...mouths],
		name = meant(value, list);
	if (name) return { face: name };
	const near = nearest(String(value), list);
	return { problem: `${label}: no ${JSON.stringify(value)}${near ? ` (did you mean ${near}?)` : ""}. Pick one of ${list.join(", ")}` };
}

function readParts(raw, { mouths, rest, stickers }, label) {
	const problems = Object.keys(raw)
		.filter((key) => !PARTS.includes(key))
		.map((key) => {
			const near = nearest(key, PARTS);
			return `${label} has no ${key}${near ? ` (did you mean ${near}?)` : ""}: it takes ${PARTS.join(", ")}`;
		});
	const eyes = stickers ? ["open", ...Object.keys(stickers.eyes)] : [],
		all = [...(rest ? [rest.replace(/^Mouth_/, "")] : []), ...mouths],
		face = {};
	const one = (key, value, list, none) => {
		const found = meant(value, list),
			near = found ? undefined : nearest(String(value), list);
		if (!found)
			problems.push(
				`${label}.${key}: ${list.length ? `no ${JSON.stringify(value)}${near ? ` (did you mean ${near}?)` : ""}. Pick one of ${list.join(", ")}` : none}`,
			);
		return found;
	};
	if (raw.feeling !== undefined) face.feeling = one("feeling", raw.feeling, FEELING_NAMES, "");
	const bare = "their face has only one pair of eyes. make_character with path and face gives a GLB a face of stickers";
	for (const side of ["R", "L"]) {
		const eye = raw[`eye${side}`] !== undefined ? `eye${side}` : raw.eyes !== undefined ? "eyes" : undefined,
			brow = raw[`brow${side}`] !== undefined ? `brow${side}` : raw.brows !== undefined ? "brows" : undefined;
		// Told once for both.
		if (eye && !(eye === "eyes" && side === "L" && !face.eyeR)) face[`eye${side}`] = one(eye, raw[eye], eyes, bare);
		if (brow && !(brow === "brows" && side === "L" && !face.browR)) face[`brow${side}`] = one(brow, raw[brow], FEELING_NAMES, "");
	}
	if (raw.mouth !== undefined) face.mouth = one("mouth", raw.mouth, all, "their model has no mouths to choose from");
	if (raw.extra !== undefined)
		face.extra = (Array.isArray(raw.extra) ? raw.extra : [raw.extra]).flatMap(
			(each) => one("extra", each, stickers?.extras ?? [], "their face has none. make_character with path and face gives a GLB a face of stickers") ?? [],
		);
	const { look } = raw;
	if (look !== undefined) {
		if (Array.isArray(look) && look.length === 2 && look.every((each) => typeof each === "number" && Math.abs(each) <= 1)) face.look = look;
		else problems.push(`${label}.look: [to the picture's right, up], -1 to 1 each`);
	}
	return problems.length ? { problem: problems.join("; ") } : { face };
}

/** The feeling at every moment it changes: the ones that stay in the order they were asked for, and those of a gesture over them. */
export function changesOf(stay, passing, length) {
	const at = (time) =>
		[...passing].reverse().find(({ from, to }) => from <= time + 1e-6 && to > time + 1e-6)?.face ??
		[...stay].reverse().find(({ from }) => from <= time + 1e-6)?.face ??
		"neutral";
	const times = [...new Set([0, ...stay.map(({ from }) => from), ...passing.flatMap(({ from, to }) => [from, to])])]
		.filter((time) => time >= 0 && time < length)
		.sort((a, b) => a - b);
	return times
		.map((from, i) => ({ from, to: times[i + 1] ?? length, face: at(from) }))
		.reduce((out, each) => {
			const last = out.at(-1);
			if (last?.face === each.face) last.to = each.to;
			else out.push(each);
			return out;
		}, []);
}

/** Puts the feelings on the face, and answers what the eyes wear. `mouths`: the ones the character has; `rest`: the one that is there when no other is; `talks`: when the mouth that talks is open; `head`: how large the head is. */
export function wear(body, felt, { mouths, rest, stickers, talks, head }) {
	const used = new Set(),
		shows = [],
		worn = [],
		extras = [],
		open = talks.map(({ from, to }) => ({ from, to }));
	for (const { from, to, face } of felt) {
		const parts = typeof face !== "string" ? face : isFeeling(face) ? { feeling: face } : { mouth: face },
			feeling = FEELINGS[parts.feeling ?? "neutral"],
			asked = parts.mouth !== undefined,
			{ mouths: named, eyes: looks = [] } = feeling,
			gapes = feeling.gapes && !asked,
			droops = feeling.droops && !asked;
		const mouth = asked
			? mouths.find((each) => each === parts.mouth)
			: named.flatMap((name) => mouths.find((each) => each.toLowerCase() === name.toLowerCase()) ?? [])[0];
		const pair = stickers && looks.find((look) => Object.hasOwn(stickers.eyes, look));
		worn.push({ from, R: parts.eyeR ?? pair, L: parts.eyeL ?? pair, ...(parts.look && { look: parts.look }) });
		if (parts.extra?.length) extras.push({ from, to, names: parts.extra });
		if (mouth) {
			used.add(mouth);
			shows.push({ from, to, face: mouth });
		} else if (gapes && !talks.some((talk) => talk.from < from + 0.9 && talk.to > from)) {
			const until = Math.min(to, from + 0.9);
			body.set("part.Mouth.positionZ", from, FACE_FORWARD);
			body.set("part.Mouth.positionZ", until, 0);
			open.push({ from, to: until });
		}
		if (rest && !mouth) body.set(`part.${rest}.rotationZ`, from, droops && /smile|senyum/i.test(rest) ? 180 : 0);
		for (const [side, sign] of [
			["R", -1],
			["L", 1],
		]) {
			const { tilt, raise, one } = parts[`brow${side}`] ? FEELINGS[parts[`brow${side}`]] : feeling;
			const turn = one && side === "L" ? 0 : tilt * sign,
				up = one && side === "L" ? -0.15 : raise;
			body.ease(`part.Eyebrow${side}.rotationZ`, from, turn);
			body.ease(`part.Eyebrow${side}.positionY`, from, up * 0.014 * head);
			// The brows of a blocky face are only there when they say something.
			const shown = Math.abs(turn) > 5 || up > 0.9;
			body.set(`part.Brow${side}.positionZ`, from, shown ? FACE_FORWARD : 0);
			if (shown) {
				body.set(`part.Brow${side}.rotationZ`, from, turn);
				body.set(`part.Brow${side}.positionY`, from, Math.max(0, up) * 0.045);
			}
		}
	}
	for (const side of ["R", "L"]) body.set(`part.Brow${side}.positionZ`, -1, 0);
	// Only one mouth at a time.
	if (rest) {
		body.set(`part.${rest}.visible`, -1, true);
		const others = [...open, ...shows]
			.sort((a, b) => a.from - b.from)
			.reduce((out, { from, to }) => {
				const last = out.at(-1);
				if (last && from <= last.to + 1e-6) last.to = Math.max(last.to, to);
				else out.push({ from, to });
				return out;
			}, []);
		for (const { from, to } of others) {
			body.set(`part.${rest}.visible`, from, false);
			if (to < body.length) body.set(`part.${rest}.visible`, to, true);
		}
	}
	// While it talks, the mouth that opens takes the place of the one that feels.
	for (const mouth of used) {
		const path = `part.Mouth_${mouth}.positionZ`;
		body.set(path, -1, 0);
		for (const { from, to } of shows.filter(({ face }) => face === mouth)) {
			body.set(path, from, FACE_FORWARD);
			for (const talk of talks)
				if (talk.from < to && talk.to > from) {
					body.set(path, Math.max(from, talk.from), 0);
					if (talk.to < to) body.set(path, talk.to, FACE_FORWARD);
				}
			if (to < body.length) body.set(path, to, 0);
		}
	}
	for (const name of new Set(extras.flatMap(({ names }) => names))) {
		body.set(`part.Extra_${name}.positionZ`, -1, 0);
		for (const { from, to, names } of extras)
			if (names.includes(name)) {
				body.set(`part.Extra_${name}.positionZ`, from, FACE_FORWARD);
				if (to < body.length) body.set(`part.Extra_${name}.positionZ`, to, 0);
			}
	}
	return worn;
}

/** The look of closed eyes, for a blink. */
const CLOSED = "closed";
/** How far eyes go that look somewhere, in units, where the face does not say. */
const GAZE = [0.011, 0.0055];

/** Blinks, and eyes that go ahead of the head and are never quite still. After the head has its turns. `worn`: from wear. */
export function eyes(body, seed, { pupils = {}, stickers } = {}, worn = []) {
	const shut = blinks(body.length, seed, body.quick),
		round = (value) => Math.round(value * 1e5) / 1e5;
	for (const part of ["Eyelids", "LidR", "LidL"]) {
		body.set(`part.${part}.positionZ`, 0, 0);
		for (const time of shut) {
			body.set(`part.${part}.positionZ`, time, FACE_FORWARD);
			body.set(`part.${part}.positionZ`, time + 0.1, 0);
		}
	}
	const at = (time) => [...worn].reverse().find(({ from }) => from <= time + 1e-6);
	/** The pupils on the face, by the look of the eye they go with ("" for the one at rest). */
	const own = new Set([""]);
	if (stickers)
		for (const side of ["R", "L"]) {
			const lookAt = (time) => {
				const look = at(time)?.[side],
					known = look !== undefined && Object.hasOwn(stickers.eyes, look) ? look : "";
				return known && stickers.eyes[known] === "none"
					? known
					: CLOSED in stickers.eyes && shut.some((from) => time >= from - 1e-6 && time < from + 0.1 - 1e-6)
						? CLOSED
						: known;
			};
			const steps = [...new Set([0, ...worn.map(({ from }) => from), ...shut.flatMap((from) => [from, from + 0.1])])]
				.filter((time) => time < body.length)
				.sort((a, b) => a - b)
				.map((time) => ({ time, look: lookAt(time) }))
				.filter(({ look }, i, list) => i === 0 || look !== list[i - 1].look);
			const pupilOf = (look) => {
				const kind = look ? stickers.eyes[look] : undefined;
				return kind === "none" ? undefined : kind === "own" ? look : "";
			};
			if (steps.some(({ look }) => look))
				for (const { time, look } of steps) {
					body.set(`part.Eye${side}.visible`, time, !look);
					body.set(`part.Pupil${side}.visible`, time, pupilOf(look) === "");
				}
			for (const name of new Set(steps.flatMap(({ look }) => look || [])))
				for (const { time, look } of steps) body.set(`part.Eye${side}_${name}.positionZ`, time, look === name ? FACE_FORWARD : 0);
			for (const name of new Set(steps.flatMap(({ look }) => pupilOf(look) || []))) {
				own.add(name);
				for (const { time, look } of steps) body.set(`part.Pupil${side}_${name}.visible`, time, pupilOf(look) === name);
			}
		}
	const [wide, high] = stickers?.gaze ?? GAZE,
		gaze = (time) => {
			const [x, y] = at(time)?.look ?? [0, 0];
			return [x * wide, y * high];
		};
	const put = (time, x, y) => {
		const [gx, gy] = gaze(time);
		for (const side of ["R", "L"])
			for (const name of own) {
				const part = `part.Pupil${side}${name && `_${name}`}`,
					follows = pupils[side],
					forward = name ? FACE_FORWARD : 0;
				body.set(`${part}.positionX`, time, round(x + gx));
				body.set(`${part}.positionY`, time, round(y + gy));
				if (follows || forward) body.set(`${part}.positionZ`, time, round(forward + (follows?.(x + gx, y + gy) ?? 0)));
			}
	};
	if (own.size > 1 || worn.some(({ look }) => look)) for (const { from } of [{ from: 0 }, ...worn]) put(from, 0, 0);
	if (!body.alive) return;
	const random = randomOf(seed + 0.75);
	const ahead = body.glances.map(({ time, by }) => ({ from: Math.max(0, time - 0.07), to: time + 0.16, x: Math.max(-0.011, Math.min(0.011, by * 0.0003)) }));
	for (let time = 0; time < body.length; time += 0.35 + 0.9 * random()) {
		const x = (random() - 0.5) * 0.0058 * body.alive,
			y = (random() - 0.5) * 0.0032 * body.alive;
		if (!ahead.some(({ from, to }) => time > from - 0.05 && time < to + 0.05)) put(time, x, y);
	}
	for (const { from, to, x } of ahead) {
		put(from, x, 0);
		put(to, 0, 0);
	}
}
