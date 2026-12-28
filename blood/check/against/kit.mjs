// How the actions of the check are written: each as the first editor is told it (`old`: the ops of one draft, docs/agent/ops.md)
// and as the new one is (`new`: messages). In a message, "@take" is the id of the clip an agent named take,
// "@Main:2" the second clip on the track Main, "@#Main" that track, "@file:film" the media of a file
// (in both). `host: true`: the message is on its way in another branch, so a module that doesn't know it yet is no failure.
// `setup: true`: only the first editor needs it. `no: true`: both have to refuse it.

export const FILES = {
	film: { path: "film.mp4", type: "video" },
	second: { path: "second.mp4", type: "video" },
	voice: { path: "voice.wav", type: "audio" },
	photo: { path: "photo.png", type: "image" },
	tall: { path: "tall.png", type: "image" },
	song: { path: "song.wav", type: "audio" },
	quiet: { path: "quiet.wav", type: "audio" },
	tracks: { path: "tracks.mp4", type: "video" },
};

// The first editor's ops, short

export const on = (name, type) => ({ name, ...(type && { type }) });
export const clip = (agent_id, asset, start, duration, more = {}) => ({ agent_id, name: agent_id, asset, start, duration, ...more });
export const main = (...args) => ({ op: "add", track: on("Main", "video"), element: clip(...args) });
export const add = (track, type, element) => ({ op: "add", track: on(track, type), element });
export const text = (agent_id, words, start, duration, more = {}) =>
	add("Titles", "text", { agent_id, name: agent_id, text: words, start, duration, ...more });
export const sound = (agent_id, asset, start, duration, more = {}) => add("Sound", "audio", clip(agent_id, asset, start, duration, more));
export const set = (id, more) => ({ op: "set", match: { agentId: id }, ...more });

/** An action: its name, what the first editor is told, what the new one is. */
export const act = (name, old, now, more = {}) => ({ name, old: [old].flat(), new: typeof now === "function" ? now : [now].flat(), ...more });

// A message to the new one, short

export const say = (name, clip, more = {}) => ({ do: name, ...(clip && { clip: `@${clip}` }), ...more });
export const animation = (name, clip, more) => say(`animation.${name}`, clip, more);
export const looks = (name, clip, more) => say(`looks.${name}`, clip, more);
export const keyed = (path, keys, more = {}) => keys.map(([time, value, easing]) => ({ path, time, value, ...(easing && { easing }), ...more }));
export const waits = { host: true };

export const film = (id, start, duration, more = {}) => main(id, "film", start, duration, { trimStart: 1, ...more });
export const transition = (name, id, type, seconds, more = {}, now = {}) =>
	act(name, { op: "transition", match: { agentId: id }, type, duration: seconds, ...more }, looks("transition", id, { kind: type, seconds, ...now }));

export const WORDS = [["there", 0.2, 0.5], ["is", 0.5, 0.7], ["nothing", 0.75, 1.2], ["here.", 1.2, 1.6], ["so", 2.4, 2.6], ["we", 2.6, 2.8], ["go", 2.85, 3.1], ["home", 3.1, 3.6], ["now", 3.7, 4.1]]
	.map(([word, start, end]) => ({ text: word, start, end }));
export const caption = (agent_id, start, duration, words, more = {}) =>
	add("Captions", "text", { agent_id, name: agent_id, start, duration, caption: { text: words.map(([w]) => w).join(" "), words: words.map(([word, from, to]) => ({ text: word, start: from, end: to })) }, ...more });

// What only a person can do in the first editor, and what an agent asks it

/** Steps on the page (person.mjs). The messages may be a function of what is there: `{ before, after, answer, clip }`. */
export const person = (name, steps, now, more = {}) => ({ name, old: [], person: steps, new: typeof now === "function" ? now : [now].flat(), ...more });
/** A question. `told` picks what counts from both answers: `[what, first, new]` for each. */
export const asked = (name, ask, now, told, more = {}) => ({ name, old: [], ask, new: typeof now === "function" ? now : [now].flat(), told, ...more });
export const sounds = (name, clip, more) => say(`sound.${name}`, clip, more);
export const place = (name, clip, more) => say(`place.${name}`, clip, more);
export const scenes = (name, more) => say(`scenes.${name}`, null, more);
export const music = (agent_id, asset, start, duration, more = {}) => add("Music", "audio", clip(agent_id, asset, start, duration, more));
