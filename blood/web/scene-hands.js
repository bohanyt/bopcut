// Hands in an open 3D scene: a press in the preview takes the clip that is nearest there, a drag moves it where the pointer
// goes, and its handles move it one way, turn it or size it. In the free view a drag looks around, and the camera of
// the film stays. The page works out where things are (space/things.js, space/hands); the package `model` makes the
// step (`model.drag`, model/drag.blood). What is drawn is in scene-marks.js, the buttons in scene-bar.js.
import { openFilm, send, wake } from "./bridge.js";
import { cardOf } from "./dock.js";
import { openWords } from "./handles.js";
import { held } from "./hands.js";
import { typesIn } from "./keys.js";
import { addressOf, media, SECOND } from "./media.js";
import { isBusy, isChanging, onOver } from "./over.js";
import { isPosing, onPosing } from "./posing.js";
import { sceneBar } from "./scene-bar.js";
import { aimOf, asideOf, draw, hasPlace, heldAt, marksOf, placesOf } from "./scene-marks.js";
import { ARROWS, asideDrag, caught, floorDrag, footOf, moveDrag, scaleDrag, sizeFor, turnDrag } from "./space/hands/drag.js";
import { handleSizes, thingsAt } from "./space/hands/shapes.js";
import { aimedAt, along, clamp, framed, minus, orbited, panned, viewNumbers, zoomedAt } from "./space/hands/view.js";
import { cutsOf } from "./stand.js";
import { say } from "./words.js";

/** Points: how far the pointer goes before a press is a drag, and how near a place pulls. */
const SLACK = 3;
const PULL = 7;
/** Degrees: how near a quarter turn pulls, and the steps with Shift. */
const PULL_TURN = 4;
const TURN_STEP = 15;
/** How small and how large each size can be. */
const LIMITS = { modelScale: [0.01, 1000] };
const SIZES = [0.01, 1000];
const rounded = (value, steps = 100) => Math.round(value * steps) / steps + 0;

async function bytesOf(name) {
	const address = await addressOf("media", name);
	if (!address) throw Error("its file is gone");
	return (await fetch(address)).arrayBuffer();
}

/** `player` answers how large texts are drawn, and looks from somewhere else: `textSizes(clips)`, `lookFrom(camera)`, `onDrawn(listener)`. */
export function sceneHands(surface, player, place) {
	const picture = draw("svg", { "aria-hidden": "true" });
	const readout = Object.assign(document.createElement("div"), { className: "readout", hidden: true });
	const outside = Object.assign(document.createElement("button"), { type: "button", className: "outside", hidden: true });
	const told = Object.assign(document.createElement("div"), { className: "told", hidden: true });
	told.role = "status";
	const layer = Object.assign(document.createElement("div"), { id: "scene-hands", hidden: true });
	layer.append(picture, readout, told, outside);
	document.body.append(layer);
	const views = { frame: lookAtPicked, give: () => giveView(false), key: () => giveView(true), free: () => (view ? leave() : look(scene?.camera)) };
	const does = (what) => (views[what] ? views[what]() : choose(what));
	const bar = sceneBar(does, () => surface.focus({ preventScroll: true }));
	outside.addEventListener("pointerdown", (event) => event.stopPropagation());
	outside.addEventListener("click", lookAtPicked);

	/** Which clips are selected in the open 3D scene and which can be taken, or null in a flat one. */
	let inside = null;
	let state = null;
	/** Where the preview is: `[left, top, width, height]`, or null. */
	let room = null;
	let cuts = [0, 0, 0, 0];
	/** So far the free view goes beyond the picture, above, right, below and left: the camera may stand there. */
	let reach = [0, 0, 0, 0];
	/** Reads the scene (`Things`), with three.js, which comes with the first one. */
	let reader = null;
	let coming = false;
	let scene = null;
	let seen = "";
	/** Files that were read since: boxes that were a guess are known. */
	let reads = 0;
	let last = "";
	let tool = "move";
	/** The clip whose aim is held in place of itself. */
	let aiming = null;
	/** The camera somebody looks around with, and the scene it is in. */
	let view = null;
	let viewIn = "";
	/** The view is on its way to the camera: `{ revision, frames }`. It is there with the next step of the project. */
	let given = null;
	/** The press: `{ kind, id, … }`, and what is shown of it: `{ kind, grab, readout, lines }`. */
	let press = null;
	let shown = null;
	let next = 0;

	const isOpen = () => !!inside && !!room && !state.playing && !isBusy();
	const sceneName = () => `${state.opened}/${state.path}`;
	const scale = () => room[2] / state.width;
	/** The place of the pointer in the picture, in its pixels from the top left. */
	const at = ({ clientX, clientY }) => ({ x: (clientX - room[0]) / scale(), y: (clientY - room[1]) / scale() });
	const pixels = (points) => points / scale();
	const thingOf = (clip) => scene?.things.find((thing) => thing.clip === clip);

	/** Reads what stands there, when anything it is read from has changed. */
	function read() {
		const film = openFilm();
		if (!film) return;
		if (!reader) {
			if (!coming) {
				coming = true;
				import("./space/things.js").then(({ Things }) => {
					reader = { Things, things: null };
					wake();
				}, (error) => console.info(`The handles of the 3D scene can't be loaded: ${error.message}`));
			}
			return;
		}
		if (reader.things?.film !== film) {
			// The memory of a window that is gone went with it.
			reader.things = new reader.Things({ film, bytes: bytesOf, changed: () => (reads++, wake()) });
			seen = "";
		}
		const texts = scene?.texts ?? [];
		const now = [state.opened, state.revision, state.path, state.cut, state.seen, media.changes, reads, JSON.stringify(view), JSON.stringify(player.textSizes(texts))].join("/");
		if (now === seen) return;
		seen = now;
		scene = reader.things.at(state.seen / SECOND, { size: (name) => media.get(name), texts: player.textSizes, view });
	}

	/** Around the picture in its card, between the name of the card and the bar under it. */
	function beyond() {
		if (!view || place.hidden) return [0, 0, 0, 0];
		const under = place.getBoundingClientRect();
		const name = document.getElementById("stage")?.getBoundingClientRect();
		const top = name?.height ? name.bottom : (cardOf("preview")?.y ?? room[1]);
		return [room[1] - top, under.right - room[0] - room[2], under.top - room[1] - room[3], room[0] - under.left].map((far) => Math.max(0, Math.floor(far)));
	}

	function lay() {
		if (view && (!inside || sceneName() !== viewIn)) look(null);
		const isOn = isOpen();
		if (isOn) read();
		if (layer.hidden === isOn) layer.hidden = !isOn;
		if (!isOn) {
			last = "";
			if (press) giveUp();
			showBar();
			return;
		}
		const size = { width: room[2], height: room[3] };
		reach = beyond();
		const now = [seen, room, cuts, reach, JSON.stringify(inside), tool, aiming, JSON.stringify(shown), isChanging(), isPosing(), held().fingers, document.documentElement.lang].join("|");
		if (now === last) return;
		last = now;
		const [above, right, below, left] = reach;
		const [wide, high] = [left + size.width + right, above + size.height + below];
		Object.assign(layer.style, { left: `${room[0] - left}px`, top: `${room[1] - above}px`, width: `${wide}px`, height: `${high}px`, clipPath: cuts.some(Boolean) ? `inset(${cuts.map((cut) => `${cut}px`).join(" ")})` : "" });
		picture.setAttribute("viewBox", `${-left} ${-above} ${wide} ${high}`);
		layer.classList.toggle("free", !!view);
		layer.classList.toggle("looking", shown?.kind === "look");
		told.hidden = !view;
		showBar();
		if (view) {
			const lines = [bar.untold(), say("The export shows what the camera sees", "Hasil ekspor tetap dari kamera")].filter(Boolean);
			if (told.dataset.lines !== lines.join("\n")) told.replaceChildren(...lines.map((line) => Object.assign(document.createElement("span"), { textContent: line })));
			told.dataset.lines = lines.join("\n");
		}
		if (!scene || isChanging()) {
			picture.replaceChildren();
			readout.hidden = outside.hidden = true;
			return;
		}
		const share = scale();
		const marks = marksOf({ scene, view: { sight: scene.sight, scale: share, on: ({ x, y }) => ({ x: x * share, y: y * share }) }, room: size, reach, sizes: handleSizes(size, held().fingers), tool, aiming, picked: inside.picked, free: inside.free, drag: shown, isFree: !!view, isPosing: isPosing() });
		picture.replaceChildren(...marks.parts);
		readout.hidden = !marks.readout;
		if (marks.readout) {
			readout.textContent = marks.readout.text;
			Object.assign(readout.style, { left: `${marks.readout.x + left}px`, top: `${marks.readout.y + above}px` });
		}
		outside.hidden = !marks.isOutside;
		if (marks.isOutside) outside.textContent = say("Outside the picture: show it", "Di luar gambar: lihat");
	}

	function showBar() {
		const isDocked = !place.hidden;
		const home = isDocked ? place : layer;
		if (!inside) return bar.element.remove();
		if (bar.element.parentElement !== home) home.append(bar.element);
		const only = inside.picked.length === 1 ? thingOf(inside.picked[0]) : null;
		const filming = scene?.things.findLast(({ kind }) => kind === "camera");
		const why = !only
			? ""
			: !hasPlace(only)
				? say("This light comes from all sides: nothing to move.", "Cahaya ini datang dari semua arah: tidak ada yang bisa digeser.")
				: only === filming && !view
					? say("You are looking through this camera. Turn on the free view to move it.", "Kamu melihat lewat kamera ini. Aktifkan tampilan bebas untuk menggesernya.")
					: "";
		bar.show({ tool, onlyMoves: !!only && only.kind !== "card" && only.kind !== "model", isFree: !!view, films: !!filming, why, floating: !isDocked });
	}

	function choose(what) {
		tool = what;
		lay();
	}

	/** Looks from there; null: through the camera again. */
	function look(camera) {
		view = camera ? { ...camera, look: null, tone: null } : null;
		viewIn = view ? sceneName() : "";
		player.lookFrom(view);
		wake();
		if (room && inside && state) requestAnimationFrame(lay);
	}
	function leave() {
		given = null;
		look(null);
	}

	/** At the selected clips from as near as they fit, or at everything with a picture when nothing is selected. */
	function lookAtPicked() {
		if (!scene) return;
		const picked = scene.things.filter(({ clip }) => inside.picked.includes(clip));
		const all = picked.length ? picked : scene.things.filter(({ corners }) => corners.length);
		look(framed(scene.sight, all.flatMap((thing) => placesOf(thing, scene.sight.canvas))));
	}

	/**
	 * The camera of this moment gets the view, and the picture stays. Without one a camera is added. `isKey`: as a keyframe
	 * of all of where it stands, and seen through the camera that is where it is.
	 */
	function giveView(isKey) {
		if (!view && !isKey) return;
		const { set, to } = view ? viewNumbers(view) : {};
		given = { revision: state.revision, frames: 0, isKey };
		send({ kind: "hold", does: "scene-view", fields: JSON.stringify({ view: { ...set, ...to }, ...(isKey && { keys: true }) }), held: false });
	}

	const step = (what, change, isHeld) => send({ kind: "hold", does: `scene-${what}`, fields: JSON.stringify({ ...change, what: what === "resize" ? "size" : what }), held: isHeld });

	/** Moves these together: the first follows the pointer and is caught, `axis` keeps it to one way. */
	function startMove(grab, all, from, axis) {
		const { sight, things, hits } = scene;
		const [leader] = all;
		const isAim = aiming === leader.clip && all.length === 1 && aimOf(leader) !== null;
		const spot = heldAt(leader, sight.canvas, isAim ? leader.clip : null);
		const way = axis && ARROWS[axis];
		const aside = axis && asideOf(sight, spot, axis);
		const moved = (thing, by) => Object.fromEntries(["x", "y", "z"].flatMap((name, i) => (Math.abs(by[i]) < 1e-9 || (thing.kind === "ground" && name !== "y") ? [] : [[name, rounded(thing.at[i] + by[i])]])));
		const changeBy = (by, to) => {
			if (!isAim) return { to: Object.fromEntries(all.map((thing) => [thing.clip, moved(thing, by)])) };
			if (leader.kind === "camera") {
				const { set, to: place } = viewNumbers(aimedAt({ camera: leader.camera, canvas: sight.canvas }, to), leader.place.turn);
				return { to: { [leader.clip]: place }, set: { [leader.clip]: set } };
			}
			return { set: { [leader.clip]: Object.fromEntries(["X", "Y", "Z"].map((name, i) => [`lightTarget${name}`, rounded(to[i])])) } };
		};
		// A model that stands on something stays on it: the arrow of Y lifts it.
		const foot = grab ? null : footOf(leader, things.filter((thing) => !all.includes(thing)), hits);
		const slide = foot && floorDrag(sight, foot, from);
		const ground = things.find(({ kind }) => kind === "ground");
		const stands = !isAim && leader.corners.length > 0;
		return {
			kind: "move",
			spot,
			sight,
			changeBy,
			goes: slide ? (to) => along(spot, minus(slide(to), foot), 1) : aside ? asideDrag(sight, spot, from, way, aside) : moveDrag(sight, spot, from, way),
			below: stands ? Math.max(...leader.corners.map((corner) => corner[1])) - spot[1] : 0,
			ground: stands && ground && !all.includes(ground) ? ground.at[1] : undefined,
			axis,
		};
	}

	/** A press that went on: the clip under it goes along, or in the free view the view does. */
	function startDrag() {
		const { grab, from, own, top, more } = press;
		const picked = (first) => [first, ...scene.things.filter((thing) => thing !== first && inside.picked.includes(thing.clip) && hasPlace(thing))];
		const [kind, of] = /^(\w+):?(.*)$/.exec(grab ?? "")?.slice(1) ?? [];
		// The ids that are selected may have come after the press: a clip of a group brings the others.
		const only = scene.things.find(({ clip }) => inside.picked.includes(clip));
		if (kind === "arrow" && only) return startMove(grab, [only], from, of);
		if ((kind === "icon" || kind === "aim") && thingOf(of) && !(view && kind === "icon" && !own)) return startMove(grab, [thingOf(of)], from, thingOf(of).kind === "ground" ? "y" : undefined);
		if (kind === "ring" && only) {
			const turn = only.turns.find(({ key }) => key === of);
			const { ring } = handleSizes({ width: room[2], height: room[3] }, held().fingers);
			return turn && { kind: "turn", turn, clip: only.clip, goes: turnDrag(scene.sight, only.pivot, turn.axis, sizeFor(scene.sight, only.pivot, pixels(ring)), from) };
		}
		if (kind === "size" && only) return { kind: "scale", thing: only, goes: scaleDrag(scene.sight, only.pivot, from) };
		// Looking around would otherwise move whatever the drag began on: there a clip is selected first.
		const leader = own ?? (view || more ? null : top);
		if (leader) {
			aiming = null;
			return startMove(null, picked(leader), from);
		}
		return view ? { kind: "look", how: more ? "pan" : "orbit", sight: scene.sight } : null;
	}

	function drag(event, isHeld) {
		const to = at(event);
		const { does, from } = press;
		if (does.kind === "look") {
			look(does.how === "pan" ? panned(does.sight, from, to) : orbited(does.sight.camera, to.x - from.x, to.y - from.y, does.sight.canvas.height));
			shown = { kind: "look" };
		} else if (does.kind === "move") {
			const goes = does.goes(to);
			const { place, lines } = event.shiftKey || event.ctrlKey || event.metaKey ? { place: goes, lines: [] } : caught({ sight: does.sight, from: does.spot, to: goes, pixels: pixels(PULL), ground: does.ground, below: does.below });
			step("drag", does.changeBy(minus(place, does.spot), place), isHeld);
			shown = { kind: "move", grab: press.grab, lines, readout: does.axis && press.grab.startsWith("arrow") ? `${does.axis.toUpperCase()} ${Math.round(place["xyz".indexOf(does.axis)])}` : null };
		} else if (does.kind === "turn") {
			const { where, key, value } = does.turn;
			const asked = value + does.goes(to);
			const quarter = Math.round(asked / 90) * 90;
			const turned = event.shiftKey ? Math.round(asked / TURN_STEP) * TURN_STEP : Math.abs(asked - quarter) < PULL_TURN && !event.ctrlKey && !event.metaKey ? quarter : asked;
			// A clip's own turn is at most one full turn either way; the others hold ten.
			const now = rounded(key === "turn" ? turned % 360 : clamp(turned, -3600, 3600), 10);
			step("turn", { [where]: { [does.clip]: { [key]: now } } }, isHeld);
			shown = { kind: "turn", grab: press.grab, readout: `${Math.round(now)}°` };
		} else if (does.kind === "scale") {
			const { sizes, clip } = does.thing;
			const limits = sizes.map(({ key, value }) => (LIMITS[key] ?? SIZES).map((limit) => limit / Math.max(Math.abs(value), 1e-6)));
			// All by the same share, as far as the first of them can go.
			const by = clamp(does.goes(to), Math.max(...limits.map(([least]) => least)), Math.min(...limits.map(([, most]) => most)));
			const now = Object.fromEntries(sizes.map(({ key, value }) => [key, by === 1 ? value : rounded(value * by, 10000)]));
			step("resize", { [sizes[0].where]: { [clip]: now } }, isHeld);
			shown = { kind: "scale", grab: press.grab, readout: `${Math.round(Math.abs(Object.values(now)[0]) * 100)}%` };
		}
		lay();
	}

	/** With nothing selected Escape leaves the free view, and only the next one leaves the scene. */
	const endsView = ({ target }) => view && !layer.hidden && inside?.picked.length === 0 && !typesIn(target) && !document.querySelector("dialog[open], :popover-open, #menu:not([hidden])") && !target.closest?.("#script");
	const stop = () => {
		cancelAnimationFrame(next);
		next = 0;
	};
	function end() {
		press = shown = null;
		last = "";
		lay();
	}
	function giveUp() {
		if (!press) return;
		stop();
		const { does, was } = press;
		if (does?.kind === "look" || does?.kind === "pinch") look(was);
		else if (does) send({ kind: "hold", does: "", fields: "", held: false });
		end();
	}

	layer.addEventListener("pointerdown", (event) => {
		if (!isOpen() || !scene) return;
		const from = at(event);
		// A second finger in the free view: two pan and zoom, unless the first one drags a clip.
		if (press && view && press.touch && event.pointerType === "touch" && event.pointerId !== press.id && (!press.does || press.does.kind === "look")) {
			stop();
			const first = press.now ? at(press.now) : press.from;
			Object.assign(press, { other: event.pointerId, does: { kind: "pinch", sight: scene.sight, starts: [first, from], now: [first, from] } });
			layer.setPointerCapture(event.pointerId);
			return;
		}
		if (press) return;
		// The middle button pans the view; Alt goes around whatever is under the pointer.
		const looks = view && (event.button === 1 ? "pan" : event.button === 0 && event.altKey ? "orbit" : null);
		if (event.button !== 0 && !looks) return;
		event.preventDefault();
		surface.focus({ preventScroll: true });
		const grab = looks ? null : (event.target.closest?.("[data-grab]")?.dataset.grab ?? null);
		const more = event.shiftKey || event.ctrlKey || event.metaKey;
		const icon = /^(?:icon|aim):(.*)$/s.exec(grab ?? "")?.[1];
		const under = looks ? [] : icon !== undefined ? [thingOf(icon)].filter(Boolean) : grab ? [] : thingsAt(scene.sight, scene.things, from, scene.hits);
		const own = (!more && under.find(({ clip }) => inside.picked.includes(clip))) || null;
		press = { id: event.pointerId, x: event.clientX, y: event.clientY, from, grab, under, own, top: under[0] ?? null, more, touch: event.pointerType === "touch", was: view, does: looks ? { kind: "look", how: looks, sight: scene.sight } : null };
		// Seen through the camera a press selects at once, as on a flat canvas; in the free view it may be to look around.
		press.isPicked = !looks && !own && (icon !== undefined ? !view : !grab && !view);
		if (press.isPicked) pick(under, more);
		if (icon !== undefined && (own || !view)) aiming = grab.startsWith("aim") ? icon : null;
		layer.setPointerCapture(event.pointerId);
	});
	const pick = (things, more) => send({ kind: "pickIn", clips: things.map(({ clip }) => clip), more });

	layer.addEventListener("pointermove", (event) => {
		if (!press) return;
		if (press.does?.kind === "pinch") {
			const { starts, now, sight } = press.does;
			const which = [press.id, press.other].indexOf(event.pointerId);
			if (which < 0) return;
			now[which] = at(event);
			const middle = ([one, two]) => ({ x: (one.x + two.x) / 2, y: (one.y + two.y) / 2 });
			const apart = ([one, two]) => Math.max(1, Math.hypot(one.x - two.x, one.y - two.y));
			look(zoomedAt(sight, apart(starts) / apart(now), middle(starts), middle(now)));
			return;
		}
		if (event.pointerId !== press.id) return;
		if (!press.moves) {
			if (Math.hypot(event.clientX - press.x, event.clientY - press.y) < SLACK) return;
			press.does ??= startDrag();
			if (!press.does) return;
			press.moves = true;
		}
		press.now = event;
		// No more than the screen shows.
		next ||= requestAnimationFrame(() => {
			next = 0;
			if (press?.moves && press.does?.kind !== "pinch") drag(press.now, true);
		});
	});
	layer.addEventListener("pointerup", (event) => {
		if (!press || (event.pointerId !== press.id && event.pointerId !== press.other)) return;
		stop();
		const was = press;
		if (was.moves && was.does.kind !== "pinch") drag(event, false);
		else if (!was.does && !was.isPicked && !(was.grab && !was.under.length)) {
			// A press without a drag goes to what lies on top.
			pick(was.under, was.more);
			if (!was.grab?.startsWith("aim")) aiming = null;
		}
		end();
	});
	// Also when the layer is gone before the finger is, as when the film begins to play.
	for (const lost of ["pointercancel", "lostpointercapture"]) layer.addEventListener(lost, (event) => press && (event.pointerId === press.id || event.pointerId === press.other) && giveUp());
	window.addEventListener(
		"keydown",
		(event) => {
			if (event.key !== "Escape" || event.repeat || (!press && !endsView(event))) return;
			event.preventDefault();
			event.stopImmediatePropagation();
			if (press) giveUp();
			else leave();
		},
		true,
	);
	layer.addEventListener("mousedown", (event) => view && event.button === 1 && event.preventDefault());
	layer.addEventListener("dragstart", (event) => event.preventDefault());
	// The wheel comes nearer to what is under the pointer. Without the free view it is the preview's (closer.js).
	layer.addEventListener(
		"wheel",
		(event) => {
			if (!view || !scene || press) return;
			event.preventDefault();
			const turned = event.deltaY * [1, 16, 100][event.deltaMode];
			look(zoomedAt({ camera: view, canvas: scene.sight.canvas }, Math.exp(clamp(turned, -40, 40) / 300), at(event)));
		},
		{ passive: false },
	);
	const under = (event) => (scene ? thingsAt(scene.sight, scene.things, at(event), scene.hits) : []);
	layer.addEventListener("dblclick", (event) => {
		if (event.target.closest?.("[data-grab], .scene-bar") || !under(event)[0]?.isText) return;
		openWords();
	});
	layer.addEventListener("contextmenu", (event) => {
		event.preventDefault();
		if (press || !room || event.target.closest?.(".scene-bar")) return;
		const { left, top } = surface.getBoundingClientRect();
		const all = under(event).map(({ clip }) => clip);
		send({ kind: "menuIn", clips: [...all.filter((clip) => inside.picked.includes(clip)), ...all], x: event.clientX - left, y: event.clientY - top });
	});
	for (const listen of [onOver, onPosing]) listen(() => state && lay());
	// The picture comes after the frame that asked for it, and only then it is known how large its texts are.
	player.onDrawn(() => state && isOpen() && lay());
	return {
		/** A key of the editor for one of the buttons, by its name. */
		does(what) {
			if (!isOpen() || press || bar.isOff(what)) return;
			does(what);
		},
		/** `Laid.in_scene`: nothing in a flat scene. */
		show(now) {
			const picked = inside?.picked.join();
			inside = now ? JSON.parse(now) : null;
			if (inside?.picked.join() !== picked && aiming && !inside?.picked.includes(aiming)) aiming = null;
		},
		/** After every frame, as the handles of a flat scene (handles.js). */
		draw(now, slot, { left, top }) {
			state = now;
			room = null;
			if (slot?.visible && slot.rect[2] > 0) {
				const [x, y, width, height] = slot.rect;
				room = [x + left, y + top, width, height];
				cuts = cutsOf(slot);
			}
			if (given && state.revision !== given.revision) {
				send({ kind: "note", text: given.isKey ? say("Camera keyframe added.", "Keyframe kamera ditambahkan.") : say("The camera now has this view.", "Kamera sekarang memakai tampilan ini.") });
				leave();
			} else if (given && ++given.frames > 5) given = null;
			lay();
		},
	};
}
