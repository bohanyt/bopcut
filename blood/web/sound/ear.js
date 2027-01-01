// What the page alone knows of hearing: which clips and tracks play without their effects for now, and who watches
// what an effect does (`down.js`) or draws the tones behind an equalizer (`bands.js`). The mixer of the preview asks here (`ear` in web/sources/sound.js); an export never does.
import { onFrame, onMade } from "../bridge.js";
import { tellLasting } from "../wants.js";

const dry = { clip: new Set(), track: new Set() };
/** Meters on the page: `{ element, of, heard }`, where `of` answers `[kind, id]`. */
const meters = new Set();
/** Graphs on the page: `{ element, of, draw }`. */
const graphs = new Set();
/** The node that knows the tones of a clip or a track, by `kind id`. */
const nodes = new Map();
/** Who is told that something is to be heard otherwise. */
const listeners = new Set();
export const onHeardOtherwise = (listener) => listeners.add(listener);

const watching = (kind, id, all = meters) =>
	[...all].filter((one) => {
		// A panel that was built anew has others.
		if (!one.element.isConnected) return void (one.seen && all.delete(one));
		one.seen = true;
		const [of, whose] = one.of();
		return of === kind && whose === id;
	});

export const ear = {
	isDry: (kind, id) => dry[kind].has(id),
	isWatched: (kind, id) => watching(kind, id).length > 0,
	heard(kind, id, values) {
		for (const one of watching(kind, id)) one.heard(values);
	},
	isDrawn: (kind, id) => watching(kind, id, graphs).length > 0,
	tones(kind, id, node) {
		if (node) nodes.set(`${kind} ${id}`, node);
		else nodes.delete(`${kind} ${id}`);
	},
};

/** From now on `draw` gets the node with the tones of `of()` in each frame while the film plays, and null while it does not. */
export const watchTones = (one) => graphs.add(one);

/** From now on `heard` gets what the effects of `of()` do, about 20 times a second while they play. */
export const watchEffects = (one) => meters.add(one);

function tellDry() {
	tellLasting("dry", { clips: [...dry.clip], tracks: [...dry.track] });
}

/** Hears what the panel of the sounds answers. */
export function keepEar() {
	let opened = -1;
	onFrame(({ state }) => {
		for (const one of graphs) {
			if (one.element.isConnected) {
				one.seen = true;
				one.draw((state.playing && nodes.get(one.of().join(" "))) || null);
			} else if (one.seen) graphs.delete(one);
		}
		if (state.opened === opened) return;
		opened = state.opened;
		nodes.clear();
		dry.clip.clear();
		dry.track.clear();
	});
	onMade(({ ok, got }) => {
		const { clips = [], tracks = [], on } = (ok && got?.dry) || {};
		if (!clips.length && !tracks.length) return;
		for (const id of clips) on ? dry.clip.add(id) : dry.clip.delete(id);
		for (const id of tracks) on ? dry.track.add(id) : dry.track.delete(id);
		// The answer comes in the middle of a frame.
		setTimeout(() => {
			tellDry();
			for (const listener of listeners) listener();
		});
	});
}

/** The effects of a track are far down in the settings of its clips. */
export function showTrackEffects() {
	const show = (tries) => {
		const title = document.querySelector('#settings [data-key="bus"]');
		if (title) title.scrollIntoView({ block: "start" });
		else if (tries) requestAnimationFrame(() => show(tries - 1));
	};
	requestAnimationFrame(() => show(5));
}
