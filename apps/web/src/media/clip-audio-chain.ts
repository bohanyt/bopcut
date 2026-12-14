// A clip's sound in preview after its volume: its equalizer, as BiquadFilterNodes that follow a change
// while the sound plays, then its audio effect, into the mix. The export runs the same filters and
// effect sample by sample (designClipAudio in media/audio-effects).

import { connectAudioEffect, designAudioEffect, readAudioEffect } from "./audio-effects";
import { eqIsActive, eqNodeSettings, readEq, type EqFilter, type EqSettings } from "./audio-eq";

/** How fast a changed band moves to its new setting while the sound plays (a time constant, in seconds). */
const GLIDE_SECONDS = 0.012;

export interface ClipAudioChain {
	/** Where the clip's sound goes in, after its volume. */
	input: AudioNode;
	/** Changes the equalizer while the sound plays. */
	setEq: (settings: EqSettings) => void;
	/** Hears the clip after its equalizer and effect, for a spectrum; made the first time it is asked for. */
	analyser: () => AnalyserNode;
	/** Silences the effect's tail at the clip's end (`time` in context time), as the export cuts it there. */
	end: (time: number) => void;
	dispose: () => void;
}

function applyFilter({ node, filter, glideFrom }: { node: BiquadFilterNode; filter: EqFilter; glideFrom: number | null }): void {
	// A new kind of filter jumps to its settings; the same kind glides there, so a drag does not crackle.
	const glide = glideFrom !== null && node.type === filter.type;
	if (node.type !== filter.type) node.type = filter.type;
	const set = (param: AudioParam, value: number) => {
		if (!glide) {
			param.cancelScheduledValues(0);
			param.value = value;
			return;
		}
		param.cancelScheduledValues(glideFrom);
		param.setTargetAtTime(value, glideFrom, GLIDE_SECONDS);
	};
	set(node.frequency, filter.frequency);
	set(node.Q, filter.Q);
	set(node.gain, filter.gain);
}

export function connectClipAudio({ context, params, destination }: {
	context: BaseAudioContext;
	params: Record<string, unknown>;
	destination: AudioNode;
}): ClipAudioChain {
	const input = context.createGain();
	const output = context.createGain();
	output.connect(destination);
	const effect = readAudioEffect({ params });
	const effectChain = effect
		? connectAudioEffect({ context, design: designAudioEffect({ ...effect, sampleRate: context.sampleRate }), destination: output })
		: null;
	const afterEq: AudioNode = effectChain?.input ?? output;
	input.connect(afterEq);
	// Made when the equalizer first does something, so a clip without one has no filters.
	let filters: BiquadFilterNode[] | null = null;
	let applied: EqFilter[] = [];
	let analyser: AnalyserNode | null = null;

	/** `glide`: while the sound plays; the clip's first setting is there from its first sample. */
	const update = (settings: EqSettings, glide: boolean) => {
		const next = eqNodeSettings(settings);
		if (!filters) {
			if (!eqIsActive(settings)) return;
			// Turned on while playing, each filter starts flat at its band's frequency and glides to its setting.
			const start = glide ? eqNodeSettings({ ...settings, bypass: true }) : next;
			filters = start.map((filter) => {
				const node = context.createBiquadFilter();
				applyFilter({ node, filter, glideFrom: null });
				return node;
			});
			applied = start;
			input.disconnect();
			let last: AudioNode = input;
			for (const node of filters) {
				last.connect(node);
				last = node;
			}
			last.connect(afterEq);
		}
		const now = context.currentTime;
		next.forEach((filter, index) => {
			const old = applied[index];
			if (old && old.type === filter.type && old.frequency === filter.frequency && old.Q === filter.Q && old.gain === filter.gain) return;
			applyFilter({ node: filters![index], filter, glideFrom: glide ? now : null });
		});
		applied = next;
	};
	update(readEq(params), false);

	return {
		input,
		setEq: (settings) => update(settings, true),
		analyser: () => {
			if (!analyser) {
				analyser = context.createAnalyser();
				analyser.fftSize = 4096;
				analyser.smoothingTimeConstant = 0.75;
				output.connect(analyser);
			}
			return analyser;
		},
		end: (time) => effectChain?.end(time),
		dispose: () => {
			effectChain?.dispose();
			for (const node of [input, output, ...(filters ?? []), ...(analyser ? [analyser] : [])]) node.disconnect();
		},
	};
}
