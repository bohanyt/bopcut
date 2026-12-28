// What a person does in the properties of a clip in the first editor, and the press or the typed value in the new
// one's tabs that goes with it; ramps, clips that play backwards and shaky videos; and a project saved as one file.
import { act, add, clip, film, person, place, say, set, text } from "./kit.mjs";

const cards = (...elements) => elements.map((element) => add("Cards", "video", element));
/** Presses `key` in the tab of a package, or with `value` types or chooses it there, for these clips. */
const tab = (feature, clips, key, value) => ({ do: `${feature}.${value === undefined ? "press" : "typed"}`, place: "settings", clips: clips.map((c) => `@${c}`), at: 0, lang: "en", key, ...(value !== undefined && { body: String(value) }) });
/** A film from the start of the second file on. */
const second = (id, start, duration) => ({ op: "add", track: { name: "Main", type: "video" }, element: clip(id, "second", start, duration, { trimStart: 0.5, sourceAudio: true }) });
/** The line of the speed in the tab: seconds of a file that plays from 1 to 9 s, and how fast it goes there. */
const line = (...points) => points.map(([at, rate]) => `${(at - 1) / 8}/${0.5 + (0.5 * Math.log(rate)) / Math.log(FAR)}`).join(" ");
const FAR = 5;
/** A clip is selected, something is done in its properties, and the same is done in the new editor's tab. */
const inTab = (name, on, steps, now, more = {}) => person(name, async (o) => { await o.select(...[on].flat()); await steps(o); }, now, more);
/** A camera that was held still, as it is measured: flat colours don't move. */
const still = (from, to) => Array.from({ length: Math.round((to - from) * 30) }, (_, i) => [from + i / 30, 0, 0, 0, 1]);

export const tabScripts = [
	{
		name: "tabs-place",
		start: [film("one", 0, 5), ...cards(clip("photo", "photo", 0, 4, { params: { "transform.scaleX": 0.5, "transform.scaleY": 0.5 } }))],
		actions: [
			inTab("opacity", "photo", (o) => o.type("Opacity", 40), tab("place", ["photo"], "opacity", 40)),
			inTab("a place", "photo", (o) => o.type("Position Y", -120), tab("place", ["photo"], "y", -120)),
			inTab("a size", "photo", (o) => o.type("Scale", 60), tab("place", ["photo"], "scale", 60)),
			inTab("a turn", "photo", (o) => o.type("Rotate", 20), tab("place", ["photo"], "turn", 20)),
			inTab("mirrored", "photo", (o) => o.press("Flip left to right"), tab("place", ["photo"], "mirror")),
			inTab("to the left", "photo", (o) => o.press("Align to the left of the frame"), tab("place", ["photo"], "align:left")),
			inTab("over the whole frame", "photo", (o) => o.press(/^Fill: /), tab("place", ["photo"], "part:whole")),
			inTab("a blend mode", "photo", (o) => o.choose("Blend Mode", "Screen"), tab("looks", ["photo"], "blend", "screen")),
			inTab("two clips at once", ["film", "photo"], (o) => o.type("Opacity", 70), tab("place", ["one", "photo"], "opacity", 70)),
		],
	},
	{
		name: "tabs-moving",
		start: [film("one", 0, 5, { sourceAudio: true }), ...cards(clip("photo", "photo", 0, 4, { params: { "transform.scaleX": 0.5, "transform.scaleY": 0.5 } })), text("title", "Hello there", 0, 3)],
		actions: [
			inTab("it fades in", "photo", (o) => o.choose("In", "Fade"), tab("animation", ["photo"], "in", "fade")),
			inTab("and falls out", "photo", (o) => o.choose("Out", "Fall"), tab("animation", ["photo"], "out", "fall")),
			inTab("a text pops in", "Hello there", (o) => o.choose("In", "Pop"), tab("animation", ["title"], "in", "pop")),
			inTab("none after all", "photo", (o) => o.choose("In", "None"), tab("animation", ["photo"], "in", "none")),
			inTab("a keyframe", "photo", (o) => o.press("Toggle position x keyframe"), tab("animation", ["photo"], "keyed x")),
			inTab("motion blur", "photo", (o) => o.press("Motion blur", "switch"), tab("animation", ["photo"], "blur")),
			inTab("quieter", "film", (o) => o.type("Volume", -6), tab("sound", ["one"], "volume", -6)),
		],
	},
	{
		name: "ramps",
		start: [film("one", 0, 8, { sourceAudio: true }), second("two", 10, 2)],
		actions: [
			act("slower for a moment", set("one", { speed: [{ at: 3, rate: 1 }, { at: 3.5, rate: 0.5 }, { at: 4.5, rate: 0.5 }, { at: 5, rate: 1 }] }), tab("place", ["one"], "paceLine", line([3, 1], [3.5, 0.5], [4.5, 0.5], [5, 1]))),
			act("one speed again", set("one", { speed: 1 }), say("agent.speed", "one", { rate: 1 })),
			inTab("fast in the middle", "film", (o) => o.press("Speed up in the middle"), tab("place", ["one"], "ramp", "fast-middle")),
			inTab("slow from there on", "film", (o) => o.press("Ease into slow motion"), tab("place", ["one"], "ramp", "slow-in")),
			inTab("slow until there", "film", (o) => o.press("Ease out of slow motion"), tab("place", ["one"], "ramp", "slow-out")),
			inTab("slow on a moment", "film", (o) => o.press("Slow down on a moment"), tab("place", ["one"], "ramp", "slow-moment")),
			act("none again", set("one", { speed: 1 }), say("agent.speed", "one", { rate: 1 })),
			inTab("twice as fast", "film", (o) => o.type("Speed", 2), tab("place", ["one"], "speed", 2)),
			act("another ramp", set("one", { speed: [{ at: 3, rate: 1 }, { at: 5, rate: 0.5 }] }), tab("place", ["one"], "paceLine", line([3, 1], [5, 0.5]))),
			act("a part cut out of it", { op: "cut", start: 1.5, end: 2.5 }, { do: "agent.cut", from: 1.5, to: 2.5 }),
		],
	},
	{
		// Both begin at 0.5 and 1 s of files that go on after them, so what plays is a part of each.
		name: "backwards",
		start: [film("one", 0, 4, { sourceAudio: true, params: { "transform.scaleX": 0.8, "transform.scaleY": 0.8 } }), second("two", 4, 3), text("title", "Hello there", 1, 2)],
		actions: [
			person("a video backwards", async (o) => { await o.menu("film", "Edit", "Reverse"); }, place("reverse", "one")),
			inTab("another, twice as fast first", "second", async (o) => { await o.type("Speed", 2); }, tab("place", ["two"], "speed", 2)),
			person("backwards too", async (o) => { await o.menu("second", "Edit", "Reverse"); }, tab("place", ["two"], "backwards")),
		],
	},
	{
		name: "steady",
		start: [film("one", 0, 4, { sourceAudio: true, params: { "transform.scaleX": 0.8, "transform.scaleY": 0.8 } }), second("next", 4, 3)],
		actions: [
			person("a video that was filmed by hand", async (o) => { await o.menu("film", "Picture", "Stabilize", "Medium"); }, { ...place("stabilize", "one"), strength: "medium", shake: still(0, 6) }),
		],
	},
	{
		name: "one-file",
		start: [film("one", 0, 3), ...cards(clip("photo", "photo", 1, 2, { params: { "transform.scaleX": 0.4, "transform.scaleY": 0.4 } })), text("title", "Hello there", 0.5, 2)],
		actions: [{ name: "saved as one file", old: [], new: [], setup: true, keep: { name: "sample.bopcut", steps: async (o) => { await o.press("Project menu"); await o.press(/^Save as one file(?!, )/, "menuitem"); } } }],
	},
];
