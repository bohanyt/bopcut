// What is drawn by both editors, as ops for the first one (docs/agent/models.md). All of it is made up.

/** The made-up files, by the name a clip has. */
export const FILES = { dice: "dice.glb", ball: "ball.glb", crane: "crane.glb", corners: "corners.png", place: "place.png", where: "where.png" };

const type = (file) => (file.endsWith(".glb") ? "model" : "image");
const LONG = { start: 0, duration: 4 };
const track = (name) => ({ name, type: "video" });
/** A clip of a file; `id` says which one: `dice`, or `dice-2` for a second clip of it. */
const seen = (id, params = {}, own = {}, more = {}) => {
	const file = FILES[id.split("-")[0]];
	return { agent_id: id, name: id, asset: { path: file, type: type(file), name: id.split("-")[0] }, ...LONG, params, ...(type(file) === "model" && { model3d: { params: own } }), ...more };
};
const alone = (id, own, more) => [{ op: "add", track: track(id), element: seen(id, {}, own, more) }];
/** A text with a thickness. */
const text = (words, params = {}, more = {}) => ({ agent_id: "title", name: "title", text: words, ...LONG, params: { fontFamily: "Liberation Sans", fontWeight: "bold", fontSize: 22, color: "#ffd24a", "text3d.enabled": true, "text3d.depth": 45, "text3d.sideColor": "#a8452a", ...params }, ...more });
const title = (...all) => [{ op: "add", track: { name: "title", type: "text" }, element: text(...all) }];
const drawn = (id, definitionId, params = {}, place = {}, more = {}) => ({ agent_id: id, name: id, graphic: { definitionId, params }, ...LONG, params: place, ...more });
const space = (...elements) => [{ op: "compound", agent_id: "room", name: "Room", start: 0, space: "3d", track: track("Main"), elements: elements.map((each) => ({ ...each, track: { name: each.name, ...(each.asset && { type: "video" }), ...(each.graphic && { type: "graphic" }), ...(each.text && { type: "text" }) } })) }];
const at = (x, y, z, more) => ({ "transform.positionX": x, "transform.positionY": y, "transform.positionZ": z, ...more });
const size = (by) => ({ "transform.scaleX": by, "transform.scaleY": by });

const floor = (params, place = {}) => drawn("floor", "ground3d", { groundShow: "color", groundColor: "#9098a8", ...params }, place);
const camera = (params, more) => drawn("camera", "camera3d", { cameraElevation: 14, cameraOrbit: -20, cameraDistance: 4.5, ...params }, {}, more);
const sun = (params, place = at(-500, -700, 500)) => drawn("sun", "light3d", { lightIntensity: 3, lightColor: "#ffe8c8", lightShadow: true, ...params }, place);
const photo = (params) => ({ ...drawn("place", "light3d", { lightKind: "surroundings", lightRoom: "photo", lightIntensity: 1, ...params }), asset: { path: FILES.place, type: "image", name: "place" } });
/** The same few things in every space. */
const things = [
	seen("corners", at(60, -20, -260, { ...size(0.8), "transform.rotateY": 18 })),
	seen("ball", at(-150, 40, 40, size(0.5))),
	seen("dice", at(120, 60, 80, size(0.45)), { rotationY: 35 }),
];

/** `at`: the seconds that are looked at. `mean` and `share`: how far the two may be apart, of 255 and of the points that differ by more than 8. */
export const cases = [
	{ name: "model", ops: alone("dice", { cameraOrbit: 35, cameraElevation: 25, modelScale: 0.8 }) },
	{ name: "model-light", ops: alone("ball", { lightX: -4, lightY: 3, lightZ: 2, lightIntensity: 3, lightColor: "#ffd0a0", ambientColor: "#4060c0", modelShadow: "ground", modelShadowOpacity: 0.6, modelBackground: "sky", cameraElevation: 15 }) },
	{ name: "model-toon", ops: alone("ball", { modelShading: "toon", lightX: -3, lightY: 3, lightZ: 3 }) },
	{ name: "model-moves", times: [0.5, 1.7], ops: alone("crane", { cameraOrbit: -30 }) },
	{ name: "text", ops: title("Game over", { rotationY: 26, rotationX: 6 }) },
	{ name: "text-gold", ops: title("GOLD\nand big", { rotationY: -20, "text3d.metal": 100, "text3d.shine": 80, "text3d.edge": 6, "text3d.edgeShape": "straight", textAlign: "left", letterSpacing: 6 }) },
	{ name: "text-toon", ops: title("Toon &c", { rotationY: 30, modelShading: "toon", toonOutline: 6, fontWeight: "normal" }) },
	{ name: "text-parts", times: [0.5, 1.4], ops: title("Move me", { rotationY: 20, "part.word_2.positionY": 40, "part.letter_1.rotationZ": 25, modelShadow: "ground", cameraElevation: 15 }, { keyframes: [{ path: "part.letter_5.positionY", time: 0, value: 200 }, { path: "part.letter_5.positionY", time: 1, value: 0 }, { path: "text3d.depth", time: 0, value: 5 }, { path: "text3d.depth", time: 2, value: 80 }] }) },
	{ name: "text-comes", times: [0.4, 0.9], ops: title("Coming in", { rotationY: 20, "animation.in": "letters", "animation.inDuration": 1.2 }) },
	{ name: "text-typed", times: [0.5], ops: title("Typed out", { rotationY: 20, "animation.in": "typewriter", "animation.inDuration": 1 }) },
	// Flat, for where the letters stand and when they come.
	...Object.entries({ plain: {}, left: { textAlign: "left" }, spaced: { letterSpacing: 6 } }).map(([name, params]) => ({ name: `flat-${name}`, ops: title(name === "left" ? "One\nand more" : "Typed", { "text3d.enabled": false, ...params }) })),
	{ name: "flat-comes", times: [0.2, 0.4, 0.6, 0.9, 1.1], ops: title("Coming in", { "text3d.enabled": false, "animation.in": "letters", "animation.inDuration": 1.2 }) },
	{ name: "space-text", ops: space(floor(), text("ROOM", at(0, -30, 60, { "transform.rotateY": 20 })), sun(), drawn("dim", "light3d", { lightKind: "ambient", lightIntensity: 0.4 }), camera()) },
	{ name: "space", ops: space(floor(), ...things, sun(), camera()) },
	{ name: "space-usual", ops: space(...things) },
	{ name: "space-lamps", ops: space(floor(), ...things, drawn("red", "light3d", { lightKind: "point", lightColor: "#ff4020", lightIntensity: 3 }, at(-300, -60, 200)), drawn("spot", "light3d", { lightKind: "spot", lightIntensity: 5, lightAngle: 40, lightShadow: true, shadowSoftness: 24 }, at(0, -420, 260)), drawn("dim", "light3d", { lightKind: "ambient", lightIntensity: 0.15 }), camera()) },
	{ name: "space-sky", ops: space(floor(), ...things, sun(), drawn("around", "light3d", { lightKind: "surroundings", lightColor: "#bcd2ff", lightGround: "#94907c", lightIntensity: 1.3 }), camera({ cameraTone: "natural", cameraExposure: 0.4 })) },
	{ name: "space-lens", ops: space(floor(), ...things, sun(), camera({ cameraBlur: 45, cameraGlow: 30, cameraCorners: 80, cameraTone: "film" })) },
	{ name: "floor-mirror", ops: space(floor({ groundColor: "#30343c", groundWet: 1 }), ...things, sun(), camera()) },
	{ name: "floor-wet", ops: space(floor({ groundColor: "#30343c", groundWet: 0.6, groundPuddles: 0.7, groundPuddleSize: 300 }), ...things, sun(), drawn("around", "light3d", { lightKind: "surroundings", lightColor: "#bcd2ff", lightGround: "#94907c", lightIntensity: 1 }), camera()) },
	{ name: "floor-where", ops: space({ ...floor({ groundColor: "#30343c", groundWet: 0.9, groundSize: 900 }), asset: { path: FILES.where, type: "image", name: "where" }, name: "where" }, ...things, sun(), camera()) },
	{ name: "photo", ops: space(floor(), ...things, photo({ lightTurn: 60 }), sun(), camera({ cameraTone: "natural" })) },
	{ name: "photo-shown", ops: space(floor({ groundColor: "#30343c", groundWet: 0.8, groundSize: 1500 }), ...things, photo({ lightTurn: 100, lightShown: true }), sun({ lightIntensity: 1.5 }), camera({ cameraTone: "natural" })) },
	{ name: "space-held", times: [0.6, 2.3], ops: space(floor(), ...things, sun(), camera({ "held.like": "walk", "held.strength": 1.5, "held.smooth": 0.3, "held.start": 0.4 })) },
	{ name: "space-moves", times: [1, 3], ops: space(floor(), ...things, sun(), camera({}, { keyframes: [{ path: "cameraOrbit", time: 0, value: -40, easing: "ease-in-out" }, { path: "cameraOrbit", time: 4, value: 40 }] })) },
];
