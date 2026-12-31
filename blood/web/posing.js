// Turning the parts of a 3D model over the preview, as long as the part "pose" of a panel is on the page
// (contracts/features.md, "A panel"): each part is a line there, from where it turns to its end. A press picks one, and
// a drag turns it as the hand of a clock; with Shift it goes toward the viewer or away. The package `model` gets the
// name of the part and its three turns, and makes the step.
import { onMade, openFilm, report } from "./bridge.js";
import { addressOf, SECOND } from "./media.js";
import { cutLikePreview } from "./stand.js";
import { tellLasting } from "./wants.js";

const SVG = "http://www.w3.org/2000/svg";
/** Points: how far the pointer goes before a press is a drag, and how near the middle of a turn it says nothing. */
const SLACK = 3;
const DEAD = 6;
/** Degrees that an arrow key turns by, and with Shift. */
const STEP = 5;
const SMALL = 1;

const draw = (tag, given = {}) => {
	const made = document.createElementNS(SVG, tag);
	for (const [name, value] of Object.entries(given)) made.setAttribute(name, value);
	return made;
};

const layer = draw("svg", { id: "pose" });
layer.style.display = "none";

/** The part of the panel: `{ element, clip, items, now, hold(text), settle(text), choose(name) }`. */
let asked = null;
/** Its joints, for the film and the files they are read from: `{ film, joints }`. */
let reader = null;
/** What the lines were laid out for, and what they are at: a map from the name of a part to `{ from, to, turned }`. */
let seen = "";
let places = new Map();
/** While a line is held: `{ name, joint, x, y, last, around, isDrag, isRolled, text }`. */
let press = null;
const listeners = new Set();

/** The part a person picked last stays picked: the page keeps it, the project does not. */
export function keepPart() {
	onMade(({ ok, name, got }) => {
		// The answer comes in the middle of a frame.
		if (ok && name === "model.typed" && typeof got?.part === "string") setTimeout(() => tellLasting("part", got.part));
	});
}

const isShown = ({ element }) => element.isConnected && element.getClientRects().length > 0;

/** Whether the lines are over the preview. The handles of the clip are away then, and moving it goes on. */
export const isPosing = () => layer.style.display !== "none";
export const onPosing = (listener) => listeners.add(listener);

export function showPose(given) {
	if (isShown(given)) asked = given;
}

/** Lays them over the preview. Called after every frame. */
export function drawPose() {
	if (asked && !isShown(asked)) asked = null;
	const now = report();
	const preview = asked && document.getElementById("preview")?.getBoundingClientRect();
	const isOn = !!preview?.width && !!now && (!now.playing || !!press);
	if (!isOn) {
		if (!asked && reader) {
			reader.joints?.free();
			reader = null;
		}
		seen = "";
		places = new Map();
		return show();
	}
	const { left, top, width, height } = preview;
	const next = [now.opened, now.revision, now.path, now.cut, now.playhead, asked.clip, asked.items.map(({ key }) => key), width, height].join("/");
	Object.assign(layer.style, { left: `${left}px`, top: `${top}px`, width: `${width}px`, height: `${height}px`, clipPath: cutLikePreview() });
	if (next === seen) return show();
	seen = next;
	find(next, now.playhead / SECOND).catch((error) => {
		if (next !== seen) return;
		console.info(`The parts of the model can't be found: ${error.message}`);
		places = new Map();
		show();
	});
}

async function bytesOf(name) {
	const address = await addressOf("media", name);
	if (!address) throw Error("its file is gone");
	return (await fetch(address)).arrayBuffer();
}

/** Where a hand takes hold of a part of its model at the playhead (`Joints.grip`), for a press that needs it. */
export async function gripOf({ clip, hand, part }) {
	const { Joints } = await import("./space/joints.js");
	const joints = new Joints({ film: openFilm(), bytes: bytesOf });
	try {
		return await joints.grip(clip, report().playhead / SECOND, hand, part);
	} finally {
		joints.free();
	}
}

async function find(wanted, second) {
	const film = openFilm();
	if (!film) return;
	if (reader?.film !== film) {
		reader?.joints?.free();
		// The memory of a window that is gone went with it.
		reader = { film, joints: null };
	}
	const mine = reader;
	const { Joints } = await import("./space/joints.js");
	if (mine !== reader) return;
	mine.joints ??= new Joints({ film, bytes: bytesOf });
	const given = asked;
	const found = given && (await mine.joints.of(given.clip, second, given.items.map(({ key }) => key)));
	// Something newer is on its way.
	if (wanted !== seen || mine !== reader) return;
	places = found ?? new Map();
	show();
}

function show() {
	const isOn = !!asked && places.size > 0;
	if (isOn !== isPosing()) {
		layer.style.display = isOn ? "" : "none";
		if (isOn && !layer.isConnected) document.body.append(layer);
		for (const listener of listeners) setTimeout(listener);
	}
	if (!isOn) return;
	const { width, height } = report();
	const [wide, high] = [layer.clientWidth || Number.parseFloat(layer.style.width), layer.clientHeight || Number.parseFloat(layer.style.height)];
	const on = ([x, y]) => [(x / width + 0.5) * wide, (y / height + 0.5) * high];
	const items = asked.items.filter(({ key }) => places.has(key));
	const names = items.map(({ key }) => key).join();
	if (layer.dataset.names !== names) {
		layer.dataset.names = names;
		layer.replaceChildren(...items.map(({ key }) => limbOf(key)));
	}
	items.forEach(({ key, label }, i) => {
		const limb = layer.children[i];
		const [from, to] = [on(places.get(key).from), on(places.get(key).to)];
		const line = `M${from.map((v) => v.toFixed(1)).join()}L${to.map((v) => v.toFixed(1)).join()}`;
		for (const path of limb.querySelectorAll("path")) if (path.getAttribute("d") !== line) path.setAttribute("d", line);
		const joint = limb.querySelector("circle");
		joint.setAttribute("cx", from[0].toFixed(1));
		joint.setAttribute("cy", from[1].toFixed(1));
		limb.setAttribute("aria-label", label);
		limb.setAttribute("aria-pressed", String(key === (press?.name ?? asked.now)));
	});
}

/** A line, wide enough for a finger where it is pressed. */
function limbOf(name) {
	const limb = draw("g", { class: "limb", tabindex: 0, role: "button", "data-part": name });
	limb.append(draw("path", { class: "reach" }), draw("path", { class: "line" }), draw("circle", { r: 4 }));
	return limb;
}

const nameAt = (event) => event.target.closest?.(".limb")?.dataset.part ?? "";
/** How far a point is from the line between two others. */
function farFrom([x, y], [ax, ay], [bx, by]) {
	const [dx, dy] = [bx - ax, by - ay];
	const share = Math.min(1, Math.max(0, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy || 1)));
	return Math.hypot(x - ax - share * dx, y - ay - share * dy);
}
/**
 * The part under the pointer. In a small picture the places to press lie over each other: then it is the one whose line
 * is nearest, and where two meet the one that turns there.
 */
function nearestAt(event) {
	const under = nameAt(event);
	if (!under) return "";
	const { left, top, width, height } = layer.getBoundingClientRect();
	const now = report();
	const on = ([x, y]) => [(x / now.width + 0.5) * width, (y / now.height + 0.5) * height];
	const point = [event.clientX - left, event.clientY - top];
	const all = [...layer.children].flatMap(({ dataset: { part } }) => {
		const place = places.get(part);
		if (!place) return [];
		const [from, to] = [on(place.from), on(place.to)];
		return [{ part, far: farFrom(point, from, to), turns: Math.hypot(point[0] - from[0], point[1] - from[1]) }];
	});
	const least = Math.min(...all.map(({ far }) => far));
	const near = all.filter(({ far }) => far < least + 0.5).sort((a, b) => a.turns - b.turns);
	return near[0]?.part ?? under;
}
/** Marks the part that a press would take. */
function mark(name) {
	for (const limb of layer.children) limb.classList.toggle("near", limb.dataset.part === name);
}
/** From the middle of the turn to the pointer, on the screen. */
function fromPivot(event, { from }) {
	const { left, top, width, height } = layer.getBoundingClientRect();
	const now = report();
	return [event.clientX - left - (from[0] / now.width + 0.5) * width, event.clientY - top - (from[1] / now.height + 0.5) * height];
}
const angleOf = ([x, y]) => (Math.atan2(y, x) * 180) / Math.PI;
const written = (name, turns) => [name, ...turns].join(" ");

layer.addEventListener("pointerdown", (event) => {
	const name = nearestAt(event);
	if (event.button !== 0 || press || !asked || !places.has(name)) return;
	event.preventDefault();
	event.stopPropagation();
	const joint = places.get(name);
	const way = fromPivot(event, joint);
	press = { name, joint, x: event.clientX, y: event.clientY, last: Math.hypot(...way) < DEAD ? null : angleOf(way), around: 0, isDrag: false, text: "" };
	layer.setPointerCapture(event.pointerId);
	[...layer.children].find(({ dataset }) => dataset.part === name)?.focus({ preventScroll: true });
	mark(name);
	show();
});
layer.addEventListener("pointermove", (event) => {
	if (!press) return mark(nearestAt(event));
	if (!asked) return;
	const [dx, dy] = [event.clientX - press.x, event.clientY - press.y];
	if (!press.isDrag && Math.hypot(dx, dy) < SLACK) return;
	press.isDrag = true;
	const way = fromPivot(event, press.joint);
	if (Math.hypot(...way) >= DEAD) {
		const angle = angleOf(way);
		// The short way round, however often it goes.
		if (press.last !== null) press.around += ((angle - press.last + 540) % 360) - 180;
		press.last = angle;
	}
	// All of the picture's height is half a turn.
	const roll = 180 / Math.max(1, layer.getBoundingClientRect().height);
	press.text = written(press.name, press.joint.turned(event.shiftKey ? { right: dx * roll, up: -dy * roll } : { around: press.around }));
	asked.hold(press.text);
});
layer.addEventListener("pointerup", () => {
	const was = press;
	press = null;
	if (!was || !asked) return;
	if (was.isDrag) asked.settle(was.text);
	// Only now: the panel has other sliders for another part, and what is held is given up when they come.
	if (was.name !== asked.now) asked.choose(was.name);
});
function giveUp() {
	if (!press) return;
	const was = press;
	press = null;
	if (was.isDrag) asked?.drop();
	show();
}
layer.addEventListener("pointercancel", giveUp);
layer.addEventListener("pointerleave", () => press || mark(""));
window.addEventListener(
	"keydown",
	(event) => {
		if (event.key !== "Escape" || !press) return;
		event.preventDefault();
		event.stopImmediatePropagation();
		giveUp();
	},
	true,
);
// With the keys: Enter picks a part, left and right turn it, up and down roll it.
layer.addEventListener("keydown", (event) => {
	const name = nameAt(event);
	if (!asked || !places.has(name) || event.ctrlKey || event.metaKey || event.altKey) return;
	const by = event.shiftKey ? SMALL : STEP;
	const how = { ArrowLeft: { around: -by }, ArrowRight: { around: by }, ArrowUp: { up: by }, ArrowDown: { up: -by } }[event.key];
	if (!how && event.key !== "Enter" && event.key !== " ") return;
	event.preventDefault();
	event.stopPropagation();
	if (name !== asked.now) asked.choose(name);
	if (how) asked.settle(written(name, places.get(name).turned(how)));
});
