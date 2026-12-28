// The actions of the check, each as the first editor is told it (`old`: the ops of one draft, docs/agent/ops.md)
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

const on = (name, type) => ({ name, ...(type && { type }) });
const clip = (agent_id, asset, start, duration, more = {}) => ({ agent_id, name: agent_id, asset, start, duration, ...more });
const main = (...args) => ({ op: "add", track: on("Main", "video"), element: clip(...args) });
const add = (track, type, element) => ({ op: "add", track: on(track, type), element });
const text = (agent_id, words, start, duration, more = {}) =>
	add("Titles", "text", { agent_id, name: agent_id, text: words, start, duration, ...more });
const sound = (agent_id, asset, start, duration, more = {}) => add("Sound", "audio", clip(agent_id, asset, start, duration, more));
const set = (id, more) => ({ op: "set", match: { agentId: id }, ...more });

/** An action: its name, what the first editor is told, what the new one is. */
const act = (name, old, now, more = {}) => ({ name, old: [old].flat(), new: [now].flat(), ...more });

// A message to the new one, short

const say = (name, clip, more = {}) => ({ do: name, ...(clip && { clip: `@${clip}` }), ...more });
const animation = (name, clip, more) => say(`animation.${name}`, clip, more);
const looks = (name, clip, more) => say(`looks.${name}`, clip, more);
const keyed = (path, keys, more = {}) => keys.map(([time, value, easing]) => ({ path, time, value, ...(easing && { easing }), ...more }));
const waits = { host: true };

const film = (id, start, duration, more = {}) => main(id, "film", start, duration, { trimStart: 1, ...more });
const transition = (name, id, type, seconds, more = {}, now = {}) =>
	act(name, { op: "transition", match: { agentId: id }, type, duration: seconds, ...more }, looks("transition", id, { kind: type, seconds, ...now }));

const WORDS = [["there", 0.2, 0.5], ["is", 0.5, 0.7], ["nothing", 0.75, 1.2], ["here.", 1.2, 1.6], ["so", 2.4, 2.6], ["we", 2.6, 2.8], ["go", 2.85, 3.1], ["home", 3.1, 3.6], ["now", 3.7, 4.1]]
	.map(([word, start, end]) => ({ text: word, start, end }));
const caption = (agent_id, start, duration, words, more = {}) =>
	add("Captions", "text", { agent_id, name: agent_id, start, duration, caption: { text: words.map(([w]) => w).join(" "), words: words.map(([word, from, to]) => ({ text: word, start: from, end: to })) }, ...more });

export const scripts = [
	{
		name: "split-trim",
		start: [
			main("take", "film", 0, 10, { sourceAudio: true }),
			text("title", "Hello there", 1, 3),
			sound("voice", "voice", 0, 8),
		],
		actions: [
			act("split at 3, 5.5 and 8", { op: "split-shots", match: { agentId: "take" } }, [
				{ do: "agent.split", clip: "@take", at: 3 },
				{ do: "agent.split", clip: "@Main:2", at: 5.5 },
				{ do: "agent.split", clip: "@Main:3", at: 8 },
			]),
			act("trim the end of a text", set("title", { duration: 2 }), say("agent.trim", "title", { end: 3 })),
			act("trim the start of a text", set("title", { start: 1.5, duration: 1.5 }), say("agent.trim", "title", { start: 1.5 })),
			act("trim the start of a film", set("take~shot2", { start: 3.5, trimStart: 3.5, duration: 2 }), say("agent.trim", "take~shot2", { start: 3.5 })),
			act("trim the start of a sound", set("voice", { start: 1, trimStart: 1, duration: 7 }), say("agent.trim", "voice", { start: 1 })),
			act("make a sound longer again", set("voice", { duration: 8 }), say("agent.trim", "voice", { end: 9 })),
			act("delete, the gap stays", { op: "delete", match: { agentId: "take~shot3" } }, say("agent.delete", "take~shot3", { ripple: false })),
			act("the start back over the gap", set("take~shot4", { start: 6, trimStart: 6, duration: 4 }), say("agent.trim", "take~shot4", { start: 6 })),
		],
	},
	{
		name: "cut",
		start: [
			film("one", 0, 4, { sourceAudio: true }),
			main("two", "photo", 4, 3),
			film("three", 7, 3),
			text("title", "Hello there", 1, 3, { params: { "transform.positionY": -300 } }),
			text("gone", "Short", 5, 0.5),
			sound("voice", "voice", 0, 9, { params: { fadeOut: 1 } }),
			caption("cap", 0.5, 2, [["one", 0, 0.4], ["two", 0.5, 0.9], ["three", 1, 1.4], ["four", 1.5, 1.9]]),
		],
		actions: [
			act("a second out of every track", { op: "cut", start: 1.5, end: 2.5 }, { do: "agent.cut", from: 1.5, to: 2.5 }),
			act("over a cut and a whole text", { op: "cut", start: 2.5, end: 5 }, { do: "agent.cut", from: 2.5, to: 5 }),
			act("the start", { op: "cut", start: 0, end: 0.5 }, { do: "agent.cut", from: 0, to: 0.5 }),
			act("close the gap of a deleted clip", [{ op: "delete", match: { agentId: "two" } }, set("three", { start: 2 })], { do: "agent.delete", clip: "@two", ripple: true }),
		],
	},
	{
		name: "move",
		start: [
			film("one", 0, 3),
			film("two", 3, 3, { trimStart: 4 }),
			film("three", 8, 3),
			text("title", "Hello there", 1, 1, { keyframes: keyed("opacity", [[0, 0], [0.5, 1]]) }),
			sound("voice", "voice", 0, 4),
			add("Captions", "text", { agent_id: "cap", name: "cap", start: 3.5, duration: 1, captionOf: "two", caption: { text: "one two", words: [{ text: "one", start: 0, end: 0.4 }, { text: "two", start: 0.5, end: 0.9 }] } }),
			{ op: "transition", match: { agentId: "two" }, type: "crossfade", duration: 0.5 },
		],
		actions: [
			act("a text", set("title", { start: 5 }), say("agent.move", "title", { start: 5 })),
			act("a sound", set("voice", { start: 0.52 }), say("agent.move", "voice", { start: 0.52 })),
			act("a clip away from its cut, with its caption", set("two", { start: 4 }), say("agent.move", "two", { start: 4 })),
			act("a clip against the next one", set("two", { start: 5 }), say("agent.move", "two", { start: 5 })),
			act("the last clip", set("three", { start: 9.5 }), say("agent.move", "three", { start: 9.5 })),
		],
	},
	{
		name: "speed",
		start: [
			film("one", 0, 4, { sourceAudio: true, keyframes: keyed("opacity", [[0, 0], [1, 1], [3, 0.5]]) }),
			film("two", 8, 2),
			sound("voice", "voice", 0, 3),
			add("Captions", "text", { agent_id: "cap", name: "cap", start: 1, duration: 2, captionOf: "one", caption: { text: "one two", words: [{ text: "one", start: 0, end: 0.9 }, { text: "two", start: 1, end: 1.9 }] } }),
		],
		actions: [
			act("twice as fast", set("one", { speed: 2 }), say("agent.speed", "one", { rate: 2 }), waits),
			act("half as fast", set("one", { speed: 0.5 }), say("agent.speed", "one", { rate: 0.5 }), waits),
			act("as recorded", set("one", { speed: 1 }), say("agent.speed", "one", { rate: 1 }), waits),
			act("a sound", set("voice", { speed: 1.5 }), say("agent.speed", "voice", { rate: 1.5 }), waits),
		],
	},
	{
		name: "fine-trims",
		start: [
			film("one", 0, 3, { sourceAudio: true }),
			film("two", 3, 3, { trimStart: 4 }),
			film("three", 6, 3, { trimStart: 2 }),
			{ op: "transition", match: { agentId: "three" }, type: "crossfade", duration: 0.5 },
		],
		actions: [
			act("roll later", { op: "roll", match: { agentId: "two" }, by: 0.5 }, say("agent.roll", "two", { by: 0.5 }), waits),
			act("roll the end earlier", { op: "roll", match: { agentId: "two" }, by: -0.4, edge: "end" }, say("agent.roll", "two", { by: -0.4, edge: "end" }), waits),
			act("slip", { op: "slip", match: { agentId: "two" }, by: 1 }, say("agent.slip", "two", { by: 1 }), waits),
			act("slide", { op: "slide", match: { agentId: "two" }, by: -0.5 }, say("agent.slide", "two", { by: -0.5 }), waits),
			act("roll farther than the file goes", { op: "roll", match: { agentId: "three" }, by: -9 }, say("agent.roll", "three", { by: -9 }), waits),
		],
	},
	{
		name: "freeze",
		start: [
			film("one", 0, 4, { sourceAudio: true, params: { "transform.scaleX": 0.8, "transform.scaleY": 0.8 }, keyframes: keyed("opacity", [[0, 0], [2, 1]]) }),
			film("two", 4, 2),
			text("title", "Hello there", 1, 3),
		],
		actions: [
			act("hold a frame", { op: "freeze", match: { agentId: "one" }, at: 1, duration: 1.5 }, say("agent.freeze", "one", { at: 1, duration: 1.5, image: "@still:one~freeze" }), waits),
			act("hold the first frame", { op: "freeze", match: { agentId: "two" }, at: 5.5, duration: 1 }, say("agent.freeze", "two", { at: 5.5, duration: 1, image: "@still:two~freeze" }), waits),
		],
	},
	{
		name: "compound",
		start: [
			film("one", 0, 4, { sourceAudio: true }),
			film("two", 4, 3),
			text("title", "Hello there", 1, 2),
			text("late", "Later", 5, 1),
		],
		actions: [
			act("two clips into one", { op: "group", match: [{ agentId: "one" }, { agentId: "title" }], agent_id: "both", name: "Both" }, { do: "agent.compound", clips: ["@one", "@title"], name: "Both" }, waits),
			act("a crossfade out of it, with nothing left in it", { op: "transition", match: { agentId: "two" }, type: "crossfade", duration: 0.5 }, looks("transition", "two", { kind: "crossfade", seconds: 0.5 }), { no: true }),
			act("trim it", set("both", { duration: 3 }), say("agent.trim", "Main:1", { end: 3 })),
			act("how large and how loud", set("both", { params: { "transform.scaleX": 0.5, "transform.scaleY": 0.5, volume: -6 } }), [say("agent.transform", "both", { scale: 0.5 }), say("agent.volume", "both", { db: -6 })]),
			act("the next clip against it", set("two", { start: 3 }), say("agent.move", "two", { start: 3 })),
			act("a crossfade out of it", { op: "transition", match: { agentId: "two" }, type: "crossfade", duration: 0.5 }, looks("transition", "two", { kind: "crossfade", seconds: 0.5 })),
			act("apart again", { op: "ungroup", match: { agentId: "both" } }, say("agent.uncompound", "both"), waits),
		],
	},
	{
		name: "transition-kinds",
		start: Array.from({ length: 17 }, (_, i) => (i % 2 ? main(`c${i}`, "photo", i * 2, 2) : film(`c${i}`, i * 2, 2, { trimStart: 1 + i / 4 }))),
		actions: [
			transition("crossfade", "c1", "crossfade", 0.5),
			transition("slide-left", "c2", "slide-left", 0.5),
			transition("slide-up with a curve", "c3", "slide-up", 0.5, { easing: "ease-out" }, { ease: "ease-out" }),
			transition("whip", "c4", "whip", 0.4),
			transition("blur", "c5", "blur", 0.5),
			transition("zoom-in", "c6", "zoom-in", 0.5),
			transition("zoom-out", "c7", "zoom-out", 0.5),
			transition("spin", "c8", "spin", 0.5),
			transition("wipe down, a soft edge", "c9", "wipe", 0.6, { params: { direction: "down", feather: 40 } }, { direction: "down", feather: 40 }),
			transition("circle that closes", "c10", "circle", 0.6, { params: { direction: "close" } }, { direction: "close" }),
			transition("cross-zoom", "c11", "cross-zoom", 0.5),
			transition("glitch", "c12", "glitch", 0.5),
			transition("burn in red", "c13", "burn", 0.8, { params: { color: "#ff0000" } }, { color: "#ff0000" }),
			transition("flash", "c14", "flash", 0.3),
			transition("dip to white", "c15", "dip", 0.6, { color: "#ffffff" }, { color: "#ffffff" }),
			transition("the usual length", "c16", "crossfade", undefined),
		],
	},
	{
		name: "transition-edits",
		start: [
			film("one", 0, 3, { sourceAudio: true }),
			film("two", 3, 3, { trimStart: 4, sourceAudio: true }),
			film("three", 6, 3),
			main("four", "photo", 9, 3),
			...["two", "three", "four"].map((id) => ({ op: "transition", match: { agentId: id }, type: "crossfade", duration: 0.6 })),
		],
		actions: [
			act("shorter", { op: "transition", match: { agentId: "two" }, replace: true, duration: 0.3 }, looks("transition", "two", { seconds: 0.3 })),
			act("another kind", { op: "transition", match: { agentId: "three" }, replace: true, type: "slide-right" }, looks("transition", "three", { kind: "slide-right" })),
			act("a look for the clip before", set("one", { effects: [{ type: "blur", params: { intensity: 40 } }] }), looks("effect", "one", { effect: "blur", intensity: 40 })),
			act("a longer one", { op: "transition", match: { agentId: "three" }, replace: true, duration: 0.9 }, looks("transition", "three", { seconds: 0.9 })),
			act("trim the clip into the transition", set("four", { duration: 0.4 }), say("agent.trim", "four", { end: 9.4 })),
			act("none", { op: "transition", match: { agentId: "three" }, type: "none" }, looks("transition", "three", { kind: "none" })),
			act("delete the clip before", { op: "delete", match: { agentId: "one" } }, say("agent.delete", "one", { ripple: false })),
			act("delete the clip after", { op: "delete", match: { agentId: "four" } }, say("agent.delete", "four", { ripple: false })),
		],
	},
	{
		name: "transition-ends",
		start: [
			main("long", "film", 0, 4, { trimStart: 7.7, sourceAudio: true }),
			film("two", 4, 3),
			main("short", "photo", 7, 0.3),
			film("four", 7.3, 3),
			text("first", "First", 0, 2, { animate: { out: "fade" }, params: { "transform.positionY": 200 } }),
			text("next", "Next", 2, 2),
			text("moves", "Moves", 4, 2, { keyframes: keyed("transform.positionX", [[0, 0], [1, 300]]) }),
			text("last", "Last", 6, 2),
		],
		actions: [
			transition("footage that runs out", "two", "crossfade", 0.8),
			transition("a clip too short", "short", "crossfade", 0.6),
			transition("between texts", "next", "crossfade", 0.4),
			transition("a slide between texts", "last", "slide-left", 0.4),
			transition("a zoom between texts that go", "moves", "zoom-in", 0.4),
		],
	},
	{
		name: "effects",
		start: [film("one", 0, 4), text("title", "Hello there", 1, 2)],
		actions: [
			act("a blur", set("one", { effects: [{ type: "blur", params: { intensity: 40 } }] }), looks("effect", "one", { effect: "blur", intensity: 40 })),
			act("another setting", set("one", { effects: [{ type: "blur", params: { intensity: 15 } }] }), looks("effect", "one", { effect: "blur", intensity: 15 })),
			act("colours", set("one", { effects: [{ type: "color-adjust", params: { brightness: 15, saturation: -20 } }] }), looks("effect", "one", { effect: "color-adjust", brightness: 15, saturation: -20 })),
			act("curves", set("one", { effects: [{ type: "curves", params: { master: [[0, 0], [0.25, 0.18], [0.75, 0.84], [1, 1]] } }] }), looks("curves", "one", { master: [[0, 0], [0.25, 0.18], [0.75, 0.84], [1, 1]] })),
			act("one switched off", set("one", { effects: [{ type: "color-adjust", enabled: false }] }), looks("switch", "one", { effect: "color-adjust", on: false })),
			act("a glow on a text", set("title", { effects: [{ type: "glow", params: { intensity: 60 } }] }), looks("effect", "title", { effect: "glow", intensity: 60 })),
			act("an outline", set("title", { effects: [{ type: "outline", params: { width: 8, color: "#ff0000" } }] }), looks("outline", "title", { width: 8, color: "#ff0000" })),
			act("green screen", set("one", { effects: [{ type: "green-screen", params: { color: "#00ff00", similarity: 30 } }] }), looks("greenscreen", "one", { color: "#00ff00", similarity: 30 })),
			act("none left", set("title", { effects: [], effectsMode: "replace" }), looks("remove", "title", { all: "effects" })),
			act("a layer over a part", { ...add("Effect track", "effect", { agent_id: "layer", name: "vignette", effect: "vignette", effectParams: { intensity: 80 }, start: 1, duration: 2 }), track: { name: "Effect track", type: "effect", index: 1 } }, { do: "looks.effect", effect: "vignette", intensity: 80, from: 1, seconds: 2 }),
		],
	},
	{
		name: "masks",
		start: [film("one", 0, 4), main("photo", "photo", 4, 3)],
		actions: [
			act("an ellipse", set("one", { masks: [{ type: "ellipse", params: { width: 0.5, height: 0.5, feather: 20 } }] }), looks("mask", "one", { shape: "ellipse", width: 0.5, height: 0.5, feather: 20 })),
			act("a star on a photo", set("photo", { masks: [{ type: "star", params: { rotation: 15 } }] }), looks("mask", "photo", { shape: "star", rotation: 15 })),
			act("turned over", set("photo", { masks: [{ type: "star", params: { rotation: 15, inverted: true } }] }), looks("mask", "photo", { mask: "star", inverted: true })),
			act("a second one that cuts out", set("photo", { masks: [{ type: "star", params: { rotation: 15, inverted: true } }, { type: "rectangle", mode: "subtract", params: { width: 0.2, height: 0.3, centerX: 0.1 } }] }), looks("mask", "photo", { shape: "rectangle", how: "subtract", width: 0.2, height: 0.3, centerX: 0.1 })),
			act("bars", set("one", { masks: [{ type: "cinematic-bars" }] }), [looks("remove", "one", { all: "masks" }), looks("mask", "one", { shape: "cinematic-bars" })]),
			act("none", set("photo", { masks: [] }), looks("remove", "photo", { all: "masks" })),
		],
	},
	{
		name: "settings",
		start: [film("one", 0, 4, { sourceAudio: true }), text("title", "Hello there", 1, 2), sound("voice", "voice", 0, 5)],
		actions: [
			act("place and size", set("one", { params: { "transform.positionX": 120, "transform.positionY": -40, "transform.scaleX": 1.5, "transform.scaleY": 1.5 } }), say("agent.transform", "one", { x: 120, y: -40, scale: 1.5 })),
			act("turned", set("title", { params: { "transform.rotate": 12 } }), say("agent.transform", "title", { turn: 12 })),
			act("opacity", set("title", { params: { opacity: 0.4 } }), looks("opacity", "title", { opacity: 0.4 })),
			act("how loud", [set("one", { params: { volume: -12 } }), set("voice", { params: { volume: 4 } })], [say("agent.volume", "one", { db: -12 }), say("agent.volume", "voice", { db: 4 })]),
			act("blend", set("title", { params: { blendMode: "screen" } }), looks("blend", "title", { blend: "screen" })),
			act("other words", set("title", { params: { content: "Good bye" } }), say("agent.text", "title", { text: "Good bye" })),
			act("put a photo in", add("Video track", "video", clip("photo", "photo", 2, 1.5)), { do: "agent.place", media: "@file:photo", kind: "image", start: 2, duration: 1.5, id: "photo", name: "photo" }),
			act("put a film after the last", main("next", "second", 4, 3, { trimStart: 1 }), { do: "agent.place", media: "@file:second", kind: "video", start: 4, from: 1, duration: 3, length: 6, id: "next", name: "next", track: "@#Main" }),
			act("put a sound in", sound("beep", "voice", 6, 2, { trimStart: 3 }), { do: "agent.place", media: "@file:voice", kind: "audio", start: 6, from: 3, duration: 2, length: 10, id: "beep", name: "beep", track: "@#Sound" }),
		],
	},
	{
		name: "keys",
		start: [film("one", 0, 4), main("photo", "photo", 4, 3, { params: { "transform.scaleX": 0.5, "transform.scaleY": 0.5 }, effects: [{ type: "blur" }], masks: [{ type: "rectangle", params: { width: 1, height: 1 } }] }), text("title", "Hello there", 1, 3)],
		actions: [
			act("a move with a curve", set("one", { keyframes: keyed("transform.positionX", [[0, -200, "ease-out"], [1, 100, "ease-in-out"], [2, 0]]) }), animation("keys", "one", { set: "x", keys: [[0, -200, "ease-out"], [1, 100, "ease-in-out"], [2, 0]] })),
			act("one more, and one again", set("one", { keyframes: keyed("transform.positionX", [[1, 50], [3, 80]]) }), animation("keys", "one", { set: "x", keys: [[1, 50], [3, 80]] })),
			act("a window", set("one", { keyframesMode: "window", keyframes: keyed("transform.positionX", [[0.5, 0], [2.5, 10]]) }), animation("keys", "one", { set: "x", window: true, keys: [[0.5, 0], [2.5, 10]] })),
			act("opacity that jumps", set("title", { keyframes: keyed("opacity", [[0, 1], [0.5, 0.2], [1, 1]], { interpolation: "hold" }) }), animation("keys", "title", { set: "opacity", ease: "hold", keys: [[0, 1], [0.5, 0.2], [1, 1]] })),
			act("a size of a clip at a half", set("photo", { keyframes: keyed("scale", [[0, 1, "out-back"], [1, 1.5]]) }), animation("keys", "photo", { set: "scale", keys: [[0, 1, "out-back"], [1, 1.5]] })),
			act("a bounce", set("title", { keyframes: keyed("transform.positionY", [[0, -300, "bounce"], [1, 100]]) }), animation("keys", "title", { set: "y", keys: [[0, -300, "bounce"], [1, 100]] })),
			act("a curve of its own", set("title", { keyframes: keyed("transform.rotate", [[0, 0, [0.3, -0.5, 0.6, 1.4]], [1, 20]]) }), animation("keys", "title", { set: "turn", keys: [[0, 0, [0.3, -0.5, 0.6, 1.4]], [1, 20]] })),
			act("an effect", set("photo", { keyframes: keyed("effects.blur.params.intensity", [[0, 60, "ease-out"], [0.5, 0]]) }), animation("keys", "photo", { set: "effects.blur.intensity", keys: [[0, 60, "ease-out"], [0.5, 0]] })),
			act("a mask", set("photo", { keyframes: keyed("masks.rectangle.params.centerX", [[0, -1, "ease"], [0.6, 0]]) }), animation("keys", "photo", { set: "masks.rectangle.centerX", keys: [[0, -1, "ease"], [0.6, 0]] })),
			act("a colour", set("title", { keyframes: keyed("color", [[0, "#ff0000"], [1, "#0000ff"]]) }), animation("keys", "title", { set: "color", keys: [[0, "#ff0000"], [1, "#0000ff"]] })),
			act("a value without keys", set("one", { params: { "transform.positionY": 25 } }), animation("set", "one", { set: "y", value: 25 })),
			act("no keys left", set("title", { keyframes: [], keyframesMode: "replace" }), animation("clear", "title")),
		],
	},
	{
		name: "keys-and-edits",
		start: [
			main("take", "film", 0, 10, { params: { fadeOut: 1 }, animate: { in: "fade", out: "dissolve" }, keyframes: [...keyed("transform.positionX", [[1, 0, "ease-in-out"], [4, 300, "ease-out"], [9, -100]]), ...keyed("opacity", [[0, 1], [5, 0.5], [7, 1]], { interpolation: "hold" })], rules: { "transform.rotate": { kind: "sway", amount: 5, seconds: 3 } } }),
			text("title", "Hello there", 0, 6, { keyframes: keyed("transform.positionY", [[0, 0, "ease"], [6, 600]]) }),
		],
		actions: [
			act("split a clip that moves", { op: "split-shots", match: { agentId: "take" } }, [
				{ do: "agent.split", clip: "@take", at: 3 },
				{ do: "agent.split", clip: "@Main:2", at: 5.5 },
				{ do: "agent.split", clip: "@Main:3", at: 8 },
			]),
			act("cut within one that moves", { op: "cut", start: 2, end: 4 }, { do: "agent.cut", from: 2, to: 4 }),
			act("trim its start", set("take~shot4", { start: 7, trimStart: 9, duration: 1 }), say("agent.trim", "take~shot4", { start: 7 })),
		],
	},
	{
		name: "animations",
		start: [film("one", 0, 4), text("title", "Hello there", 1, 2), text("tiny", "Hi", 4, 0.4)],
		actions: [
			act("in and out", { op: "animate", match: { agentId: "title" }, in: "pop", out: "fade" }, animation("animate", "title", { in: "pop", out: "fade" })),
			act("other lengths", { op: "animate", match: { agentId: "title" }, in: { type: "typewriter", duration: 1.2 }, out: { type: "fall", duration: 0.2 } }, animation("animate", "title", { in: { type: "typewriter", seconds: 1.2 }, out: { type: "fall", seconds: 0.2 } })),
			act("one side goes", { op: "animate", match: { agentId: "title" }, in: "none" }, animation("animate", "title", { in: "none" })),
			act("a clip too short", { op: "animate", match: { agentId: "tiny" }, in: "words", out: "words" }, animation("animate", "tiny", { in: "words", out: "words" })),
			act("a push on a film", { op: "animate", match: { agentId: "one" }, in: { type: "push", duration: 4 } }, animation("animate", "one", { in: "push", inSeconds: 4 })),
			act("a hand-held camera", set("one", { params: { "shake.intensity": 3, "shake.frequency": 1.5, "shake.rotation": 0.3 } }), animation("shake", "one", { kind: "hand-held" })),
			act("motion blur", set("title", { params: { motionBlur: true } }), animation("blur", "title", { on: true })),
			act("a zoom to a point", add("Effect track", "effect", { agent_id: "zoom", name: "Zoom", effect: "zoom", effectParams: { amount: 130, centerX: 30, centerY: 40, ease: 0.5 }, start: 1, duration: 2 }), { do: "animation.zoom", from: 1, seconds: 2, amount: 130, x: 30, y: 40, ease: 0.5 }),
		],
	},
	{
		name: "rules",
		start: [film("one", 0, 6), text("title", "Hello there", 0, 5, { keyframes: [...keyed("opacity", [[0, 1], [0.5, 0.3], [1, 1]]), ...keyed("transform.rotate", [[0, 0], [1, 30]])] }), add("Dots", "text", { agent_id: "dot", name: "dot", text: "o", start: 1, duration: 3, params: { "transform.positionX": 50 } })],
		actions: [
			act("sway", set("dot", { rules: { "transform.positionY": { kind: "sway", amount: 20, seconds: 2 } } }), animation("sway", "dot", { set: "y", amount: 20, seconds: 2 })),
			act("wiggle", { op: "rules", match: ["one"], rules: { "transform.rotate": { kind: "wiggle", amount: 2, perSecond: 1, seed: 7 } } }, animation("wiggle", "one", { set: "turn", amount: 2, perSecond: 1, seed: 7 })),
			act("loop there and back", set("title", { rules: { opacity: { kind: "loop", mode: "mirror" } } }), animation("loop", "title", { set: "opacity", mirror: true })),
			act("spring", set("title", { rules: { "transform.rotate": { kind: "spring", past: 0.3, settle: 0.6 } } }), animation("spring", "title", { set: "turn", past: 0.3, settle: 0.6 })),
			act("follow", set("one", { rules: { "transform.positionY": { kind: "follow", to: "dot", amount: 0.5, offset: 10, delay: 0.2 } } }), animation("follow", "one", { set: "y", to: "@dot", amount: 0.5, offset: 10, delay: 0.2 })),
			act("follow from where it is", set("one", { rules: { "transform.positionX": { kind: "follow", to: "dot", keep: true } } }), animation("follow", "one", { set: "x", to: "@dot", keep: true })),
			act("a loop as keys", set("title", { rules: { opacity: "keyframes" } }), animation("bake", "title", { set: "opacity" })),
			act("no wiggle", set("one", { rules: { "transform.rotate": null } }), animation("stop", "one", { set: "turn" })),
			act("what is followed goes", { op: "delete", match: { agentId: "dot" } }, say("agent.delete", "dot", { ripple: false })),
		],
	},
	{
		name: "attached",
		start: [film("one", 0, 6, { keyframes: [...keyed("transform.positionX", [[0, 0], [2, 400]]), ...keyed("transform.rotate", [[0, 0], [2, 30]])] }), text("title", "Hello there", 0, 5, { params: { "transform.positionY": 300 } }), add("Dots", "text", { agent_id: "dot", name: "dot", text: "o", start: 1, duration: 3 })],
		actions: [
			act("attach", set("title", { attachTo: "one" }), animation("attach", "title", { to: "@one" })),
			act("attach at a moment", set("dot", { attachTo: { agentId: "one", at: 2 } }), animation("attach", "dot", { to: "@one", at: 2 })),
			act("move what it goes with", set("one", { params: { "transform.positionY": 90 } }), say("agent.transform", "one", { y: 90 })),
			act("let go", set("title", { attachTo: null }), animation("detach", "title")),
			act("what it goes with is deleted", { op: "delete", match: { agentId: "one" } }, say("agent.delete", "one", { ripple: false })),
		],
	},
	{
		name: "captions",
		start: [main("take", "film", 0, 10, { sourceAudio: true })],
		actions: [
			act("the words of the film", { op: "words", mediaId: "@file:film", words: WORDS }, [], { setup: true }),
			act("captions of what is said", { op: "captions", count: 3, style: {} }, { do: "text.caption", clip: "@take", count: 3, words: WORDS, style: {} }),
			act("two words in each", { op: "words-per-caption", count: 2, track: "Captions" }, { do: "text.count", count: 2 }),
			act("back to three", { op: "words-per-caption", count: 3, track: "Captions" }, { do: "text.count", count: 3 }),
			act("one text said another way", set("cap-1", { params: { content: "there was nothing" } }), say("text.fix", "Captions:1", { text: "there was nothing" })),
			act("a look for all", { op: "set", match: { track: "Captions" }, params: { color: "#ffd60a", "background.enabled": true, "background.color": "#101010" } }, { do: "text.style", track: "@#Captions", color: "#ffd60a", background: "#101010" }),
			act("trim the recording", set("take", { duration: 3 }), say("agent.trim", "take", { end: 3 })),
			act("cut a part of it", { op: "cut", start: 0.5, end: 1.2 }, { do: "agent.cut", from: 0.5, to: 1.2 }),
			act("delete the recording", { op: "delete", match: { agentId: "take" } }, say("agent.delete", "take", { ripple: false })),
		],
	},
	{
		name: "captions-wide",
		start: [main("take", "film", 0, 10, { sourceAudio: true })],
		actions: [
			act("the words of the film", { op: "words", mediaId: "@file:film", words: WORDS }, [], { setup: true }),
			act("captions in the usual style", { op: "captions" }, { do: "text.caption", clip: "@take", words: WORDS }),
			act("one word in each", { op: "words-per-caption", count: 1, track: "Captions" }, { do: "text.count", count: 1 }),
		],
	},
	{
		name: "captions-tall",
		project: { shape: "tall" },
		start: [main("take", "film", 0, 10, { sourceAudio: true })],
		actions: [
			act("the words of the film", { op: "words", mediaId: "@file:film", words: WORDS }, [], { setup: true }),
			act("captions in the usual style", { op: "captions", count: 4 }, { do: "text.caption", clip: "@take", count: 4, words: WORDS }),
			act("a recording twice as fast", set("take", { speed: 2 }), say("agent.speed", "take", { rate: 2 }), waits),
			act("a recording that moves", set("take", { start: 1 }), say("agent.move", "take", { start: 1 })),
		],
	},
	{
		name: "multicam",
		start: [film("a", 0, 6, { sourceAudio: true }), add("Cam 2", "video", clip("b", "second", 0, 6)), text("title", "Hello there", 1, 2)],
		actions: [
			act("two cameras in one clip", { op: "multicam", match: [{ agentId: "a" }, { agentId: "b" }], agent_id: "cams", name: "Cams", names: ["One", "Two"], lineUp: false }, { do: "agent.multicam", clips: ["@a", "@b"], names: ["One", "Two"], name: "Cams" }, waits),
			act("the second one from 2 to 4 s", { op: "angles", match: { agentId: "cams" }, cuts: [[0, 1], [2, 2], [4, 1]] }, [{ do: "agent.angle", angle: 2, at: 2 }, { do: "agent.angle", angle: 1, at: 4 }], waits),
			act("roll the change of camera", { op: "roll", match: { agentId: "cams~2" }, by: 0.5 }, say("agent.roll", "cams~2", { by: 0.5 }), waits),
		],
	},
	{
		name: "styles",
		start: [film("one", 0, 6), text("title", "Hello there", 0, 4), caption("cap", 1, 2, [["one", 0, 0.4], ["two", 0.5, 0.9], ["three", 1, 1.4]])],
		actions: [
			act("font, size, colour", set("title", { params: { fontFamily: "Georgia", fontSize: 12, color: "#00ffcc", textAlign: "left", fontWeight: "bold" } }), say("text.style", "title", { font: "Georgia", size: 12, color: "#00ffcc", align: "left", bold: true })),
			act("a box", set("title", { params: { "background.enabled": true, "background.color": "#222222", "background.cornerRadius": 20 } }), say("text.style", "title", { background: "#222222", radius: 20 })),
			act("an outline", set("title", { params: { "stroke.inner.color": "#000000", "stroke.inner.width": 0.08 } }), say("text.style", "title", { style: { "stroke.inner.color": "#000000", "stroke.inner.width": 0.08 } })),
			act("the word that is said", set("cap", { caption: { highlight: { color: "#ffcc00", scale: 1.1 } } }), say("text.style", "cap", { style: { "caption.activeEnabled": true, "caption.activeColor": "#ffcc00", "caption.activeScale": 1.1, "caption.highlightColor": "#ffcc00" } })),
			act("words come as they are said", set("cap", { params: { "caption.reveal": true, "caption.revealPop": 1.3 } }), say("text.style", "cap", { reveal: true, style: { "caption.revealPop": 1.3 } })),
			act("put a text in", text("next", "Good bye", 4.5, 1, { params: { fontSize: 9, "transform.positionY": 200 } }), { do: "text.add", text: "Good bye", start: 4.5, duration: 1, size: 9, y: 200, id: "next", track: "@#Titles" }),
		],
	},
];
