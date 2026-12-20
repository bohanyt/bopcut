// A clip's sound effects as a chain: which ones it has and the order they run in, after its volume.
// Stored as `audioChain` ("gate,eq,comp,sat,deess,fx,rev,limit"). A clip saved before the chain existed has the effects it
// uses, in the recommended order. An effect that changes the sound but is missing from the stored
// chain (an agent set its settings directly) takes its recommended place, so setting an effect's
// settings is always enough. Preview (media/clip-audio-chain) and export (media/audio-effects) both
// run the chain in this order.

import type { ParamDefinition, ParamValue } from "@/params";
import { EQ_PARAM_KEYS, eqIsActive, readEq, writeEq } from "./audio-eq";
import { COMP_PARAM_KEYS, DEFAULT_COMPRESSOR, compressorIsActive, readCompressor, writeCompressor } from "./audio-compressor";
import { defaultDynamics, dynamicsIsActive, dynamicsParamKeys, isDynamicsFx, readDynamics, writeDynamics } from "./audio-dynamics";
import { DEFAULT_REVERB, REV_PARAM_KEYS, readReverb, reverbIsActive, writeReverb } from "./audio-reverb";
import { DEFAULT_SATURATION, SAT_PARAM_KEYS, readSaturation, saturationIsActive, writeSaturation } from "./audio-saturation";

/**
 * Noise gate, equalizer, compressor, saturation, de-esser, the muffled/echo/radio/robot effect (one per clip),
 * reverb and limiter, in the order a new one takes its place.
 */
export const AUDIO_FX = ["gate", "eq", "comp", "sat", "deess", "fx", "rev", "limit"] as const;
export type AudioFx = (typeof AUDIO_FX)[number];
export const CHARACTER_EFFECTS = ["muffled", "echo", "radio", "robot"] as const;
export type CharacterEffect = (typeof CHARACTER_EFFECTS)[number];

/**
 * The order a new effect takes its place in: clean-up, tone, dynamics, character and space, and the
 * limiter last. The gate hears the room before anything lifts it; the compressor reacts to what the
 * equalizer leaves (a low cut first keeps rumble from pumping it); saturation warms what it evened
 * out; the de-esser catches the S sounds the compressor and saturation brought up; an echo after the compressor keeps its repeats quieter than the voice;
 * the reverb is the place all of that is heard in;
 * and only a limiter at the end keeps everything under its ceiling.
 */
export const RECOMMENDED_ORDER: readonly AudioFx[] = AUDIO_FX;

/**
 * Orders worth a note when an effect is dragged against them, because they change the sound a lot.
 * Anything else is a free choice.
 */
const ORDER_RULES: readonly { first: AudioFx; then: AudioFx; when?: (params: Record<string, unknown>) => boolean }[] = [
	{ first: "gate", then: "comp" },
	{ first: "eq", then: "comp" },
	{ first: "comp", then: "fx", when: (params) => params.audioEffect === "echo" },
	// A gate chops the reverb off, and a compressor lifts it between the words.
	{ first: "gate", then: "rev" },
	{ first: "comp", then: "rev" },
	// After the limiter, a boost or an echo can go over its ceiling again.
	{ first: "eq", then: "limit" },
	{ first: "comp", then: "limit" },
	{ first: "fx", then: "limit" },
	{ first: "sat", then: "limit" },
	{ first: "rev", then: "limit" },
];

export const AUDIO_CHAIN_PARAMS: readonly ParamDefinition[] = [
	{ key: "audioChain", labelKey: "params.audioChain", type: "text", default: "", keyframable: false },
	{ key: "audioEffectOff", labelKey: "params.audioEffectOff", type: "boolean", default: false, keyframable: false },
];
const AUDIO_CHAIN_PARAM_BY_KEY = new Map(AUDIO_CHAIN_PARAMS.map((param) => [param.key, param]));
export const AUDIO_CHAIN_PARAM_KEYS: ReadonlySet<string> = new Set(AUDIO_CHAIN_PARAM_BY_KEY.keys());

export function audioChainParamDefinition(key: string): ParamDefinition | null {
	return AUDIO_CHAIN_PARAM_BY_KEY.get(key) ?? null;
}

function isAudioFx(value: string): value is AudioFx {
	return (AUDIO_FX as readonly string[]).includes(value);
}

/** Which of them the clip has, also when it is switched off. */
export function characterOf(params: Record<string, unknown>): CharacterEffect | null {
	return CHARACTER_EFFECTS.find((character) => character === params.audioEffect) ?? null;
}

function anyStored(params: Record<string, unknown>, keys: ReadonlySet<string>): boolean {
	for (const key of keys) if (params[key] !== undefined) return true;
	return false;
}

/** Whether the effect changes the clip's sound now. */
export function audioFxActive(fx: AudioFx, params: Record<string, unknown>): boolean {
	if (isDynamicsFx(fx)) return dynamicsIsActive(fx, readDynamics(fx, params));
	if (fx === "eq") return eqIsActive(readEq(params));
	if (fx === "comp") return compressorIsActive(readCompressor(params));
	if (fx === "sat") return saturationIsActive(readSaturation(params));
	if (fx === "rev") return reverbIsActive(readReverb(params));
	return characterOf(params) !== null && params.audioEffectOff !== true;
}

/** Whether a clip from before the chain uses the effect: it has settings for it, even switched off. */
function usedBefore(fx: AudioFx, params: Record<string, unknown>): boolean {
	if (isDynamicsFx(fx)) return anyStored(params, dynamicsParamKeys(fx));
	if (fx === "eq") return anyStored(params, EQ_PARAM_KEYS);
	if (fx === "comp") return anyStored(params, COMP_PARAM_KEYS);
	if (fx === "sat") return anyStored(params, SAT_PARAM_KEYS);
	if (fx === "rev") return anyStored(params, REV_PARAM_KEYS);
	return characterOf(params) !== null;
}

/**
 * The chain with `fx` added where the recommended order puts it among the effects already there:
 * after the last one that usually runs before it, or else before the first that runs after it (a
 * chain someone reordered keeps its order).
 */
export function insertRecommended(chain: readonly AudioFx[], fx: AudioFx): AudioFx[] {
	if (chain.includes(fx)) return [...chain];
	const rank = RECOMMENDED_ORDER.indexOf(fx);
	const after = chain.findLastIndex((other) => RECOMMENDED_ORDER.indexOf(other) < rank);
	const at = after !== -1 ? after + 1 : Math.max(0, chain.findIndex((other) => RECOMMENDED_ORDER.indexOf(other) > rank));
	return [...chain.slice(0, at), fx, ...chain.slice(at)];
}

/** The clip's effects in the order they run. */
export function readAudioChain(params: Record<string, unknown>): AudioFx[] {
	const raw = params.audioChain;
	let chain: AudioFx[] = typeof raw === "string"
		? [...new Set(raw.split(",").map((part) => part.trim()).filter(isAudioFx))]
		: RECOMMENDED_ORDER.filter((fx) => usedBefore(fx, params));
	for (const fx of RECOMMENDED_ORDER) {
		if (!chain.includes(fx) && audioFxActive(fx, params)) chain = insertRecommended(chain, fx);
	}
	return chain;
}

export function writeAudioChain(chain: readonly AudioFx[]): { audioChain: string } {
	return { audioChain: chain.join(",") };
}

/** The chain with the effect at `from` moved to `to`. */
export function moveInChain(chain: readonly AudioFx[], from: number, to: number): AudioFx[] {
	const next = [...chain];
	if (from < 0 || from >= next.length || to < 0 || to >= next.length || from === to) return next;
	const [moved] = next.splice(from, 1);
	next.splice(to, 0, moved);
	return next;
}

/** The same effects in the recommended order. */
export function recommendedChain(chain: readonly AudioFx[]): AudioFx[] {
	return [...chain].sort((a, b) => RECOMMENDED_ORDER.indexOf(a) - RECOMMENDED_ORDER.indexOf(b));
}

/** The first two effects that run against an order that matters, or null when the order is usual. */
export function unusualOrder(chain: readonly AudioFx[], params: Record<string, unknown>): { first: AudioFx; then: AudioFx } | null {
	for (const rule of ORDER_RULES) {
		const first = chain.indexOf(rule.first);
		const then = chain.indexOf(rule.then);
		if (first === -1 || then === -1 || first < then) continue;
		if (rule.when && !rule.when(params)) continue;
		return { first: rule.first, then: rule.then };
	}
	return null;
}

/** Whether the effect is switched on (it may still do nothing, like a flat equalizer). */
export function audioFxOn(fx: AudioFx, params: Record<string, unknown>): boolean {
	if (isDynamicsFx(fx)) return readDynamics(fx, params).on;
	if (fx === "eq") return params.eqBypass !== true;
	if (fx === "comp") return params.compOn === true;
	if (fx === "sat") return params.satOn === true;
	if (fx === "rev") return params.revOn === true;
	return params.audioEffectOff !== true;
}

export function audioFxOnPatch(fx: AudioFx, on: boolean): Record<string, ParamValue> {
	if (isDynamicsFx(fx)) return writeDynamics(fx, { on });
	if (fx === "eq") return { eqBypass: !on };
	if (fx === "comp") return writeCompressor({ on });
	if (fx === "sat") return writeSaturation({ on });
	if (fx === "rev") return writeReverb({ on });
	return { audioEffectOff: !on };
}

/**
 * The settings an effect starts with when it is added: the equalizer flat, the compressor, saturation,
 * gate, de-esser, reverb and limiter on with their defaults, the chosen muffled/echo/radio/robot at half strength.
 */
export function audioFxAddPatch(fx: AudioFx, character: CharacterEffect = "echo"): Record<string, ParamValue> {
	if (isDynamicsFx(fx)) return writeDynamics(fx, { ...defaultDynamics(fx), on: true });
	if (fx === "eq") return writeEq({ bands: {} });
	if (fx === "comp") return writeCompressor({ ...DEFAULT_COMPRESSOR, on: true });
	if (fx === "sat") return writeSaturation({ ...DEFAULT_SATURATION, on: true });
	if (fx === "rev") return writeReverb({ ...DEFAULT_REVERB, on: true });
	return { audioEffect: character, audioEffectAmount: 50, audioEffectOff: false };
}

/** The effect's settings back to how it starts, still on. */
export function audioFxResetPatch(fx: AudioFx, params: Record<string, unknown>): Record<string, ParamValue> {
	return audioFxAddPatch(fx, characterOf(params) ?? "echo");
}

/** Settings that take the effect off the clip: it does nothing, so it is not counted as in use. */
export function audioFxRemovePatch(fx: AudioFx): Record<string, ParamValue> {
	if (isDynamicsFx(fx)) return writeDynamics(fx, defaultDynamics(fx));
	if (fx === "eq") return writeEq({ bands: {} });
	if (fx === "comp") return writeCompressor({ ...DEFAULT_COMPRESSOR, on: false });
	if (fx === "sat") return writeSaturation({ ...DEFAULT_SATURATION, on: false });
	if (fx === "rev") return writeReverb({ ...DEFAULT_REVERB, on: false });
	return { audioEffect: "none", audioEffectAmount: 50, audioEffectOff: false };
}

/** Every setting of an effect as the clip has it, those it leaves to their defaults too. */
function audioFxSettings(fx: AudioFx, params: Record<string, unknown>): Record<string, ParamValue> {
	if (isDynamicsFx(fx)) return writeDynamics(fx, readDynamics(fx, params));
	if (fx === "eq") return writeEq(readEq(params));
	if (fx === "comp") return writeCompressor(readCompressor(params));
	if (fx === "sat") return writeSaturation(readSaturation(params));
	if (fx === "rev") return writeReverb(readReverb(params));
	const amount = Number(params.audioEffectAmount ?? 50);
	return {
		audioEffect: characterOf(params) ?? "none",
		audioEffectAmount: Number.isFinite(amount) ? amount : 50,
		audioEffectOff: params.audioEffectOff === true,
	};
}

/**
 * What gives the clip `to` the effects of the clip `from`: its chain, every setting of the effects in it, and the
 * clip's own other effects taken off. Only what differs, so nothing when they sound alike already.
 */
export function copyAudioFx(from: Record<string, unknown>, to: Record<string, unknown>): Record<string, ParamValue> {
	const chain = readAudioChain(from);
	const own = readAudioChain(to);
	const patch: Record<string, ParamValue> = {};
	for (const fx of AUDIO_FX) {
		if (!chain.includes(fx)) {
			if (own.includes(fx)) Object.assign(patch, audioFxRemovePatch(fx));
			continue;
		}
		const has = own.includes(fx) ? audioFxSettings(fx, to) : {};
		for (const [key, value] of Object.entries(audioFxSettings(fx, from))) if (has[key] !== value) patch[key] = value;
	}
	if (chain.join() !== own.join()) Object.assign(patch, writeAudioChain(chain));
	return patch;
}

/** Adds an effect: its starting settings and the chain with it in its recommended place. */
export function addAudioFx(params: Record<string, unknown>, fx: AudioFx, character?: CharacterEffect): Record<string, ParamValue> {
	return { ...audioFxAddPatch(fx, character), ...writeAudioChain(insertRecommended(readAudioChain(params), fx)) };
}

/** Removes an effect: its settings back to nothing and the chain without it. */
export function removeAudioFx(params: Record<string, unknown>, fx: AudioFx): Record<string, ParamValue> {
	return { ...audioFxRemovePatch(fx), ...writeAudioChain(readAudioChain(params).filter((other) => other !== fx)) };
}
