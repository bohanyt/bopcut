// Several cuts of one video, covers, clips made into one, and cameras.
import { act, add, clip, film, person, scenes, set, text } from "./kit.mjs";

const cutsOf = (project) => project.scenes.filter((s) => s.kind !== "compound");
/** The cut that is there after the action and was not before. */
const added = ({ before, after }) => cutsOf(after).find((s) => !before.scenes.some((b) => b.id === s.id));
const everything = (s) => [...s.tracks.overlay, s.tracks.main, ...s.tracks.audio].flatMap((t) => t.elements);
/** The picture that the first editor saved for a cover, with the pixels of the frame it is of. */
const still = (now) => {
	const cover = added(now);
	const { width, height } = now.after.settings.canvasSize;
	return { media: everything(cover).find((c) => c.type === "image").mediaId, width, height };
};
const cover = (name, at, lines, more = {}) =>
	act(name, { op: "cover", at, lines, subject: false, name, ...more }, (now) => scenes("cover", { at, lines, name, picture: still(now) }));

const three = [film("one", 0, 4, { sourceAudio: true }), add("Main", "video", clip("photo", "photo", 4, 2)), add("Titles", "text", { agent_id: "title", name: "title", text: "Hello there", start: 1, duration: 2 })];

export const sceneScripts = [
	{
		name: "scenes-cuts",
		start: [...three, { op: "transition", match: { agentId: "photo" }, type: "crossfade", duration: 0.5 }],
		actions: [
			act("a tall cut", { op: "mix", name: "Short", width: 1080, height: 1920 }, scenes("new", { name: "Short", size: "9:16" })),
			act("an empty square one", { op: "mix", name: "Post", shape: "square", empty: true }, scenes("new", { name: "Post", size: "1:1", empty: true })),
			act("one as large as the first", { op: "mix", name: "Again" }, scenes("new", { name: "Again" })),
			act("a clip of the first cut", set("title", { start: 1.5 }), { do: "agent.move", clip: "@title", start: 1.5 }),
		],
	},
	{
		name: "scenes-page",
		start: three,
		actions: [
			person("another cut", (o) => o.frame("Duplicate as a new scene"), (now) => scenes("new", { name: added(now).name })),
			person("it is tall", (o) => o.frame("9:16"), ({ after }) => scenes("size", { scene: after.scenes.find((s) => s.id === after.currentSceneId).name, size: "9:16" })),
			person("its name", async (o) => {
				await o.frame("Rename");
				await o.page.waitForTimeout(300);
				await o.page.keyboard.press("Control+A");
				await o.page.keyboard.type("Teaser");
				await o.page.keyboard.press("Enter");
			}, ({ before }) => scenes("rename", { scene: before.scenes.find((s) => s.id === before.currentSceneId).name, name: "Teaser" })),
			person("back to the first, and square", async (o) => { await o.frame(/^Main scene/); await o.frame("1:1"); }, scenes("size", { scene: "Main scene", size: "1:1" })),
		],
	},
	{
		name: "scenes-one-clip",
		start: three,
		actions: [
			person("two clips as one", async (o) => { await o.select("film", "Hello there"); await o.page.keyboard.press("Alt+g"); }, scenes("compound", { clips: ["@one", "@title"] })),
			person("larger, as one", async (o) => { await o.select("Compound clip 1"); await o.type("Scale", 120); }, { do: "place.set", clip: "@Main:1", scale: 1.2 }),
			person("apart again", async (o) => { await o.select("Compound clip 1"); await o.page.keyboard.press("Alt+Shift+g"); }, scenes("uncompound", { clip: "@Main:1" })),
		],
	},
	{
		name: "scenes-cover",
		start: three,
		actions: [
			cover("Cover of a film", 2, ["HE SAID NO"]),
			cover("Two lines", 1, ["HE SAID", "NO"]),
			cover("Cover of a photo", 5, ["LOOK"]),
		],
	},
	{
		name: "scenes-cover-tall",
		project: { shape: "tall" },
		start: three,
		actions: [cover("One line", 2, ["HE SAID NO"]), cover("Two lines", 2, ["HE SAID", "NO"])],
	},
	{
		name: "scenes-cameras",
		start: [film("a", 0, 6, { sourceAudio: true }), add("Cam 2", "video", clip("b", "second", 0, 6)), add("Cam 3", "video", clip("c", "tracks", 0, 6))],
		actions: [
			act("three cameras in one clip", { op: "multicam", match: [{ agentId: "a" }, { agentId: "b" }, { agentId: "c" }], agent_id: "cams", name: "Cams", names: ["One", "Two", "Three"], lineUp: false }, scenes("multicam", { clips: ["@a", "@b", "@c"], names: ["One", "Two", "Three"], name: "Cams" })),
			act("who shows when", { op: "angles", match: { agentId: "cams" }, cuts: [[0, 1], [2, 2], [4, 3]] }, scenes("angles", { clip: "@cams", cuts: [[0, 1], [2, 2], [4, 3]] })),
			act("another list for a part", { op: "angles", match: { agentId: "cams" }, cuts: [[1, 3], [2.5, 1]], to: 3 }, scenes("angles", { clip: "@Main:1", cuts: [[1, 3], [2.5, 1]], to: 3 })),
			act("one camera in a whole piece", set("cams", { angle: 2 }), scenes("angle", { clip: "@Main:1", angle: 2, whole: true })),
			act("all of them fill the frame", { op: "angles", match: { agentId: "cams" }, fill: true }, scenes("fill", { clip: "@Main:1" })),
		],
	},
	{
		name: "scenes-cameras-tall",
		project: { shape: "tall" },
		start: [film("a", 0, 6, { sourceAudio: true }), add("Cam 2", "video", clip("b", "second", 0, 6))],
		actions: [
			act("two cameras that fill the frame", { op: "multicam", match: [{ agentId: "a" }, { agentId: "b" }], agent_id: "cams", name: "Cams", lineUp: false, fill: true }, [scenes("multicam", { clips: ["@a", "@b"], name: "Cams" }), scenes("fill", { clip: "@Main:1" })]),
			act("shown whole again", { op: "angles", match: { agentId: "cams" }, fill: false }, scenes("fill", { clip: "@Main:1", on: false })),
		],
	},
];
