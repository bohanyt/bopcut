// The settings of the effects as numbers: the keys of the project, their limits, and what counts when nobody set
// them. The table is that of `blood/sound/kinds.blood`; `check/sound` compares the two.

import { LATE, readNoise } from "./noise.js";

/** Effect, then setting: its key in the project, lowest, highest, usual. */
export const NUMBERS = {
	noise: { amount: ["noiseAmount", 0, 30, 12] },
	gate: {
		threshold: ["gateThreshold", -80, 0, -45],
		reduction: ["gateReduction", -100, 0, -24],
		attack: ["gateAttack", 0, 100, 1],
		hold: ["gateHold", 0, 1000, 60],
		release: ["gateRelease", 5, 3000, 150],
	},
	eq: {
		lowCutHz: ["eqLowCutHz", 20, 20000, 80],
		lowHz: ["eqLowHz", 20, 20000, 100],
		lowDb: ["eqLowDb", -24, 24, 0],
		mid1Hz: ["eqMid1Hz", 20, 20000, 300],
		mid1Db: ["eqMid1Db", -24, 24, 0],
		mid1Q: ["eqMid1Q", 0.1, 18, 1],
		mid2Hz: ["eqMid2Hz", 20, 20000, 1000],
		mid2Db: ["eqMid2Db", -24, 24, 0],
		mid2Q: ["eqMid2Q", 0.1, 18, 1],
		mid3Hz: ["eqMid3Hz", 20, 20000, 3500],
		mid3Db: ["eqMid3Db", -24, 24, 0],
		mid3Q: ["eqMid3Q", 0.1, 18, 1],
		highHz: ["eqHighHz", 20, 20000, 8000],
		highDb: ["eqHighDb", -24, 24, 0],
		highCutHz: ["eqHighCutHz", 20, 20000, 16000],
	},
	comp: {
		threshold: ["compThreshold", -60, 0, -18],
		ratio: ["compRatio", 1, 100, 4],
		attack: ["compAttack", 0, 300, 10],
		release: ["compRelease", 5, 3000, 150],
		knee: ["compKnee", 0, 24, 6],
		makeup: ["compMakeup", -12, 24, 0],
	},
	sat: {
		drive: ["satDrive", 0, 24, 6],
		tone: ["satTone", -100, 100, 0],
		mix: ["satMix", 0, 100, 100],
		output: ["satOutput", -24, 12, 0],
	},
	deess: {
		frequency: ["deessFrequency", 4000, 10000, 6000],
		threshold: ["deessThreshold", -60, 0, -30],
		amount: ["deessAmount", 0, 24, 6],
	},
	fx: { amount: ["audioEffectAmount", 0, 100, 50] },
	rev: {
		mix: ["revMix", 0, 100, 25],
		decay: ["revDecay", 0.2, 10, 1],
		size: ["revSize", 0, 100, 50],
		tone: ["revTone", -100, 100, 0],
		preDelay: ["revPreDelay", 0, 200, 10],
	},
	limit: {
		ceiling: ["limitCeiling", -24, 0, -1],
		release: ["limitRelease", 1, 1000, 50],
	},
};

/** Effect, then setting: its key and what it can be; the first counts when nobody chose. */
export const CHOICES = {
	eq: { lowCutSlope: ["eqLowCutSlope", 12, 24, 48], highCutSlope: ["eqHighCutSlope", 12, 24, 48] },
	comp: { kind: ["compStyle", "clean", "punchy", "smooth"] },
	sat: { kind: ["satStyle", "tape", "tube", "hard"] },
	fx: { kind: ["audioEffect", "", "muffled", "echo", "radio", "robot"] },
	rev: { kind: ["revType", "room", "hall", "plate"] },
};

/** Effect, then setting: the key of a switch that is off when nobody touched it. */
export const FLAGS = {
	eq: { lowCut: "eqLowCut", highCut: "eqHighCut" },
	comp: { all: "compAll", autoMakeup: "compAutoMakeup" },
};

/** The order a sound usually goes through them, and the switch of each: a second word says it switches off. */
const POWER = { noise: "noiseOn", gate: "gateOn", eq: "eqBypass off", comp: "compOn", sat: "satOn", deess: "deessOn", fx: "audioEffectOff off", rev: "revOn", limit: "limitOn" };
export const USUAL = Object.keys(POWER);

const flag = (value) => value === true || value === 1 || value === "true";

function number(value, low, high, usual) {
	const x = typeof value === "string" && value.trim() ? Number(value) : value;
	return typeof x === "number" && Number.isFinite(x) ? Math.min(high, Math.max(low, x)) : usual;
}

/** The nearest of some numbers, the larger one half way. */
export const nearest = (x, all) => all.reduce((best, n) => (Math.abs(n - x) <= Math.abs(best - x) ? n : best));

function choice(value, all) {
	if (typeof all[0] === "number") return nearest(number(value, all[0], all[all.length - 1], all[0]), all);
	return all.includes(value) ? value : all[0];
}

/** All settings of one effect. */
export function valuesOf(name, settings) {
	const out = {};
	for (const [key, [stored, low, high, usual]] of Object.entries(NUMBERS[name])) out[key] = number(settings[stored], low, high, usual);
	for (const [key, [stored, ...all]] of Object.entries(CHOICES[name] ?? {})) out[key] = choice(settings[stored], all);
	for (const [key, stored] of Object.entries(FLAGS[name] ?? {})) out[key] = flag(settings[stored]);
	// What the noise is was heard once and is no number; how loud the clip plays it says `picture`.
	if (name === "noise") Object.assign(out, { noise: readNoise(settings.noiseFloor) && settings.noiseFloor, volume: number(settings.noiseVolume, -60, 20, 0) });
	return out;
}

/** Whether an effect with these values changes the sound at all. */
const CHANGES = {
	noise: (v) => v.amount > 0 && v.noise !== null,
	gate: (v) => v.reduction < 0,
	eq: (v) => v.lowCut || v.highCut || [v.lowDb, v.mid1Db, v.mid2Db, v.mid3Db, v.highDb].some((db) => db !== 0),
	// Smooth and punchy have a ratio of their own.
	comp: (v) => v.kind !== "clean" || v.ratio > 1 || (v.makeup !== 0 && !v.autoMakeup),
	sat: () => true,
	deess: (v) => v.amount > 0,
	fx: (v) => v.kind !== "",
	rev: (v) => v.mix > 0,
	limit: () => true,
};

/**
 * What is at work, in the order the sound goes through it: `[{ name, values }]`. The order is `audioChain`; names
 * nobody knows and repeats are left out. An effect at work that the list lacks comes right after the last of those
 * it usually comes after.
 */
export function atWork(settings = {}) {
	const found = new Map();
	for (const name of USUAL) {
		const [key, off] = POWER[name].split(" ");
		if (flag(settings[key]) === !!off) continue;
		const values = valuesOf(name, settings);
		if (CHANGES[name](values)) found.set(name, values);
	}
	const order = [];
	for (const part of typeof settings.audioChain === "string" ? settings.audioChain.split(",") : []) {
		const name = part.trim();
		if (USUAL.includes(name) && !order.includes(name)) order.push(name);
	}
	for (const name of found.keys()) {
		if (order.includes(name)) continue;
		const before = USUAL.slice(0, USUAL.indexOf(name));
		order.splice(order.findLastIndex((other) => before.includes(other)) + 1, 0, name);
	}
	return order.filter((name) => found.has(name)).map((name) => ({ name, values: found.get(name) }));
}

/** Seconds a reverb is heard after its sound has ended: 60 dB down, the wait before it, and the way to the walls. */
export const ringing = ({ decay, preDelay }) => decay + preDelay / 1000 + 0.15;

/** Seconds a sound goes on after its clip has ended. */
export function tail(settings) {
	const reverb = atWork(settings).find(({ name }) => name === "rev");
	return reverb ? ringing(reverb.values) : 0;
}

/** Seconds until an effect has forgotten how it began. */
const MEMORY = {
	noise: () => 0.5,
	gate: (v) => (v.hold + 8 * v.release) / 1000,
	eq: () => 1,
	comp: (v) => (v.kind === "clean" ? (8 * v.release) / 1000 : v.kind === "punchy" ? 5 : 20),
	sat: () => 0.2,
	deess: () => 0.6,
	fx: (v) => (v.kind === "echo" ? 5 : 1),
	rev: (v) => 1.5 * ringing(v),
	limit: (v) => (8 * v.release) / 1000,
};

/** Whole seconds a mix begun in the middle has to start earlier: then also the wave of the robot is in step. */
export const lead = (settings) => Math.min(30, Math.ceil(atWork(settings).reduce((sum, { name, values }) => sum + MEMORY[name](values), 0)));

/** Samples the sound comes later than it went in. */
export const delay = (settings) => atWork(settings).reduce((sum, { name }) => sum + (LATER[name] ?? 0), 0);
const LATER = { noise: LATE, sat: 37 };

/** The same settings with every effect switched off. What is no effect stays: the pitch, the audio track of the file. */
export function without(settings) {
	const out = { ...settings };
	for (const how of Object.values(POWER)) {
		const [key, off] = how.split(" ");
		out[key] = !!off;
	}
	return out;
}

/** Whether any effect changes the sound. */
export const works = (settings) => atWork(settings).length > 0;
