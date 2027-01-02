// The buttons of an open 3D scene: what the handles over its preview do, and looking around without changing its camera.
// Under the picture where the style has a room for them (`Editor.space_h`), else over the picture at its sides.
import { held as inHand } from "./hands.js";
import { keyOf } from "./keys.js";
import { sign } from "./signs.js";
import { say } from "./words.js";

const make = (tag, given = {}, ...inside) => {
	const { ariaLabel, ...rest } = given;
	const made = Object.assign(document.createElement(tag), rest);
	if (ariaLabel) made.ariaLabel = ariaLabel;
	made.append(...inside);
	return made;
};

const howTo = () => (inHand().fingers ? say("One finger looks around, two fingers move and zoom", "Satu jari melihat sekeliling, dua jari menggeser dan zoom") : say("Drag to look around, Shift+drag to move, scroll to come closer", "Seret untuk melihat sekeliling, Shift+seret untuk menggeser, scroll untuk mendekat"));

/** `did(what)` is told "move", "turn", "scale", "frame", "give" or "free". */
export function sceneBar(did) {
	const words = new Map();
	const button = (key, drawn, className = "") => {
		const label = make("span");
		const made = make("button", { type: "button", className }, sign(drawn), label);
		made.dataset.key = key;
		made.addEventListener("click", () => made.ariaDisabled !== "true" && did(key));
		words.set(key, { made, label });
		return made;
	};
	const tools = make("div", { className: "tools" }, button("move", "all-ways"), button("turn", "spin"), button("scale", "resize"));
	const hint = make("p", { role: "status" });
	const how = make("p", { className: "how" });
	const views = make("div", { className: "views" }, button("frame", "aim", "bare"), button("give", "camera3d"), button("free", "orbit", "toggle"));
	tools.role = views.role = "group";
	const bar = make("div", { className: "scene-bar" }, tools, hint, how, views);
	bar.addEventListener("pointerdown", (event) => event.stopPropagation());
	const name = (key, label, tip = label) => {
		const { made, label: text } = words.get(key);
		if (text.textContent !== label) text.textContent = label;
		if (made.ariaLabel !== label) made.ariaLabel = label;
		const hint = [tip, keyOf(`space-${key}`)].filter(Boolean).join("  ");
		if (made.dataset.tip !== hint) made.dataset.tip = hint;
	};
	return {
		element: bar,
		/** Whether its button would do nothing now. */
		isOff(key) {
			const { made } = words.get(key);
			return !made.checkVisibility() || made.ariaDisabled === "true";
		},
		/** How to look around, where the bar has no room to say it. */
		untold: () => (how.getClientRects().length ? "" : howTo()),
		/** `why`: said in place of the tools where there is nothing to move, turn or size. */
		show({ tool, onlyMoves, isFree, why, floating }) {
			tools.ariaLabel = say("Handles in the preview", "Pegangan di preview");
			views.ariaLabel = say("Free view", "Tampilan bebas");
			bar.classList.toggle("floating", floating);
			name("move", say("Move", "Geser"));
			name("turn", say("Turn", "Putar"));
			name("scale", say("Scale", "Skala"));
			name("frame", say("Look at the selected clips", "Lihat klip terpilih"));
			name("give", say("Use for camera", "Pakai untuk kamera"), say("Put the camera where you look from now", "Taruh kamera di tempat kamu melihat sekarang"));
			const moves = howTo();
			if (isFree) name("free", say("Back to camera", "Kembali ke kamera"), `${say("Leave the free view", "Keluar dari tampilan bebas")}. ${moves}`);
			else name("free", say("Free view", "Tampilan bebas"), say("Look around without changing the camera", "Lihat sekeliling tanpa mengubah kamera"));
			for (const key of ["move", "turn", "scale"]) {
				const { made } = words.get(key);
				made.ariaPressed = String((onlyMoves ? "move" : tool) === key);
				made.ariaDisabled = onlyMoves && key !== "move" ? "true" : null;
			}
			tools.hidden = !!why;
			hint.hidden = !why;
			if (hint.textContent !== why) hint.textContent = why;
			how.hidden = !isFree || !!why;
			if (how.textContent !== moves) how.textContent = moves;
			words.get("give").made.hidden = !isFree;
			words.get("free").made.classList.toggle("on", isFree);
		},
	};
}
