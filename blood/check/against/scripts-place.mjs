// Where clips are in the picture: by numbers, and with the buttons and the mouse of the first editor's page.
import { act, add, clip, film, person, place, set, text } from "./kit.mjs";

const params = (id, list) => set(id, { params: list });
/** The pixels of the made-up files, by the ids they have in this project. */
const sizes = ({ files }) => Object.fromEntries(Object.entries({ film: [1280, 720], second: [1280, 720], photo: [800, 600], tall: [600, 900] }).filter(([name]) => files[name]).map(([name, size]) => [files[name], size]));
const cards = (...elements) => elements.map((element) => add("Cards", "video", element));
/** What a person presses for one clip, and the message for it with the sizes of the files. */
const button = (name, on, label, message, more = {}) =>
	person(name, async (o) => { await o.select(on); await o.press(label); }, (now) => ({ ...message, sizes: sizes(now) }), more);

export const placeScripts = [
	{
		name: "place-numbers",
		start: [film("one", 0, 4), ...cards(clip("photo", "photo", 0, 4)), text("title", "Hello there", 1, 2)],
		actions: [
			act("a place", params("photo", { "transform.positionX": 300, "transform.positionY": -120 }), place("set", "photo", { x: 300, y: -120 })),
			act("smaller and turned", params("photo", { "transform.scaleX": 0.5, "transform.scaleY": 0.5, "transform.rotate": -8 }), place("set", "photo", { scale: 0.5, turn: -8 })),
			act("mirrored", params("photo", { "transform.scaleX": -0.5 }), place("mirror", "photo")),
			act("from where it is", params("photo", { "transform.positionX": 340, "transform.positionY": -100 }), place("set", "photo", { dx: 40, dy: 20 })),
			act("a place at a second", set("photo", { keyframes: [{ path: "transform.positionX", time: 0, value: 340 }, { path: "transform.positionX", time: 2, value: 0 }] }), [{ do: "animation.keys", clip: "@photo", set: "x", keys: [[0, 340]] }, place("set", "photo", { x: 0, at: 2 })]),
			act("a square picture that covers its box", params("photo", { "box.shape": 1, "box.fit": "cover" }), place("crop", "photo", { shape: 1, fit: "cover" })),
			act("goes with another", set("title", { attachTo: "photo" }), place("attach", "title", { to: "@photo" })),
			act("goes on its own", set("title", { attachTo: null }), place("detach", "title")),
		],
	},
	{
		name: "place-buttons",
		start: [film("one", 0, 4), ...cards(clip("photo", "photo", 0, 4, { params: { "transform.scaleX": 0.5, "transform.scaleY": 0.5 } })), add("More cards", "video", clip("tall", "tall", 0, 4, { params: { "transform.scaleX": 0.4, "transform.scaleY": 0.4, "transform.rotate": 20 } }))],
		actions: [
			button("to the left edge", "photo", "Align to the left of the frame", place("align", "photo", { to: "left" })),
			button("to the bottom edge", "photo", "Align to the bottom of the frame", place("align", "photo", { to: "bottom" })),
			button("back to the middle", "photo", "Center horizontally in the frame", place("align", "photo", { to: "center-x" })),
			button("a turned one to the right", "tall", "Align to the right of the frame", place("align", "tall", { to: "right" })),
			button("to the top", "tall", "Align to the top of the frame", place("align", "tall", { to: "top" })),
			button("fill the frame", "photo", /^Fill: /, place("fill", "photo")),
			button("show all of it", "photo", /^Fit: /, place("fit", "photo")),
			button("fill with a turned one", "tall", /^Fill: /, place("fill", "tall")),
			button("left to right", "photo", "Flip left to right", place("mirror", "photo", { way: "across" })),
			button("top to bottom", "photo", "Flip top to bottom", place("mirror", "photo", { way: "down" })),
			person("a place typed in", async (o) => { await o.select("photo"); await o.type("Position X", 250); }, place("set", "photo", { x: 250 })),
			person("a size typed in", async (o) => { await o.select("tall"); await o.type("Scale", 60); }, place("set", "tall", { scale: 0.6 })),
			person("a turn typed in", async (o) => { await o.select("tall"); await o.type("Rotate", -15); }, place("set", "tall", { turn: -15 })),
			person("two at once", async (o) => { await o.select("photo", "tall"); await o.type("Position X", 100); }, { do: "place.set", clips: ["@photo", "@tall"], dx: 100 }),
		],
	},
	{
		name: "place-mouse",
		start: [film("one", 0, 4), ...cards(clip("photo", "photo", 0, 4, { params: { "transform.scaleX": 0.4, "transform.scaleY": 0.4, "transform.positionX": -400, "transform.positionY": 200 } }))],
		actions: [
			// 1920 pixels of the frame are 468 of the screen, and its middle is at 800, 204.
			person("drag it", async (o) => { await o.select("photo"); await o.drag([800 - 400 / 4.1026, 204 + 200 / 4.1026], [40, -20]); }, ({ before, after }) => place("drag", "photo", { dx: far(before, after, "X"), dy: far(before, after, "Y") })),
			person("near the middle it stays there", async (o) => { await o.select("photo"); await o.page.keyboard.press("Home"); await o.type("Position X", -300); await o.type("Position Y", 150); }, place("set", "photo", { x: -300, y: 150 })),
			person("dragged to near the middle", async (o) => { await o.select("photo"); await o.drag([800 - 300 / 4.1026, 204 + 150 / 4.1026], [72, -10]); }, place("drag", "photo", { dx: 295.4, dy: -41, snap: 33 })),
		],
	},
];

/** How far the photo went, in pixels of the frame. */
function far(before, after, way) {
	const at = (project) => project.scenes[0].tracks.overlay.flatMap((t) => t.elements).find((c) => c.agentId === "photo").params[`transform.position${way}`];
	return at(after) - at(before);
}
