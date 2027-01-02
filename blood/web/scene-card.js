// The card beside the name of the project: its scenes, and how fast, how large and in front of what the open one plays.
// It says what the tab "Scenes" of the bin says (`scenes.panel`), and a press goes the same way as one there.
import { onFrame, report, send, wake, where } from "./bridge.js";
import { post } from "./projects.js";
import { sign } from "./signs.js";
import { say } from "./words.js";

const make = (tag, properties = {}, ...inside) => {
	const made = Object.assign(document.createElement(tag), properties);
	made.append(...inside);
	return made;
};
const press = (key) => send({ kind: "panel", place: "bin", feature: "scenes", does: "press", key, text: "", held: false });
const typed = (key, text) => send({ kind: "panel", place: "bin", feature: "scenes", does: "typed", key, text: String(text), held: false });

/** How much a blurred background is blurred, by name. */
const BLURS = [[100, () => say("Light", "Ringan")], [200, () => say("Medium", "Sedang")], [500, () => say("Strong", "Kuat")]];
/** Colors that are one press away. The field beside them has all others. */
const COLORS = ["#000000", "#ffffff", "#1f2937", "#fb2c36", "#fdc700", "#00c950", "#2b7fff", "#ad46ff"];
/** The longer side of the small frame before a size, in points. */
const SMALL = 16;

/** The outline of a frame of this shape; one that is no shape is a square with a plus. */
function outline(shape) {
	const [wide, high] = shape.split(":").map(Number);
	const drawn = make("i");
	if (high) Object.assign(drawn.style, { width: `${SMALL * Math.min(1, wide / high)}px`, height: `${SMALL * Math.min(1, high / wide)}px` });
	return make("span", { className: high ? "shape" : "shape own" }, drawn);
}

/** Answers what opens it, at the button of the frame in the header. */
export function sceneCard(surface) {
	const card = make("div", { id: "scene-card", popover: "auto", role: "dialog" });
	document.body.append(card);
	let isOpen = false;
	/** The parts by their keys, and which state of the project they are of. */
	let parts = new Map();
	let of = "";
	let turn = 0;
	/** Whether the fields for a size of its own show, and the colors. */
	let isOwn = false;
	let isBack = false;
	let isNaming = false;

	const is = (key) => parts.get(key)?.side === "now";
	const all = (start) => [...parts.values()].filter(({ key }) => key.startsWith(start));
	const title = (key) => parts.get(key)?.label ?? "";

	const stateNow = () => {
		const { opened, revision, cut } = report() ?? {};
		return `${opened} ${revision} ${cut}`;
	};

	async function read() {
		const mine = ++turn;
		of = stateNow();
		const [{ scene }, { playhead }] = [where(), report()];
		try {
			const { parts: got } = await post("scenes.panel", { place: "bin", scene, clips: [], at: playhead, lang: document.documentElement.lang });
			if (mine !== turn || !isOpen) return;
			parts = new Map(got.map((part) => [part.key, part]));
			draw();
		} catch (error) {
			if (mine === turn) send({ kind: "note", text: error.message });
		}
	}

	function row(key, label, { before, after = "", chosen = false, does = () => press(key) }) {
		const button = make("button", { type: "button", className: "row" }, before, make("span", { className: "label", textContent: label }), make("span", { className: "side", textContent: after }));
		button.dataset.key = key;
		if (chosen) button.ariaCurrent = "true";
		button.addEventListener("click", does);
		return button;
	}
	const tool = (key, label, drawn, does) => {
		const button = make("button", { type: "button", className: "tool" }, sign(drawn), label);
		button.dataset.key = key;
		button.addEventListener("click", does);
		return button;
	};
	/** A line with its name before a list to choose from. */
	function choice(key, name, options, now, choose) {
		const list = make("select", { ariaLabel: name }, ...options.map(([value, label]) => make("option", { value, textContent: label })));
		list.value = now;
		list.dataset.key = key;
		list.addEventListener("change", () => choose(list.value));
		return make("label", { className: "line" }, make("span", { textContent: name }), list);
	}
	/** A heading that folds what is under it. */
	function folds(key, name, open, turned) {
		const button = make("button", { type: "button", className: "line" }, make("span", { textContent: name }), sign(open ? "open" : "right"));
		button.dataset.key = key;
		button.ariaExpanded = String(open);
		button.addEventListener("click", turned);
		return button;
	}

	function scenes() {
		const rows = all("open:").map((part) => {
			const now = part.side === "now";
			if (now && isNaming) return field();
			return row(part.key, part.label, {
				before: now ? sign("check") : make("span", { className: "none" }),
				after: part.shape,
				chosen: now,
				does() {
					card.hidePopover();
					if (!now) press(part.key);
				},
			});
		});
		const tools = make("div", { className: "tools" });
		// The new one opens, and the card closes over it, as for one that was there.
		tools.append(tool("new", title("new"), "duplicate", () => {
			card.hidePopover();
			press("new");
		}));
		tools.append(tool("rename", say("Rename", "Ganti nama"), "edit", () => {
			isNaming = true;
			draw();
		}));
		if (parts.has("delete")) tools.append(tool("delete", say("Delete", "Hapus"), "delete", () => press("delete")));
		return make("section", {}, make("h3", { textContent: say("Scenes", "Scene") }), ...rows, tools);
	}

	/** The name of the open scene as a field. */
	function field() {
		const before = parts.get("name")?.side ?? "";
		const input = make("input", { type: "text", value: before, ariaLabel: title("name") });
		let isDone = false;
		const done = (takes) => {
			if (isDone) return;
			isDone = true;
			isNaming = false;
			const name = input.value.trim();
			if (takes && name && name !== before) typed("name", name);
			draw();
			card.querySelector('[data-key="rename"]')?.focus();
		};
		input.addEventListener("keydown", (event) => {
			event.stopPropagation();
			if (event.isComposing || (event.key !== "Enter" && event.key !== "Escape")) return;
			// Escape leaves the name, not the card.
			event.preventDefault();
			done(event.key === "Enter");
		});
		input.addEventListener("blur", () => done(true));
		requestAnimationFrame(() => input.select());
		return input;
	}

	function sizes() {
		const known = all("size:");
		const isKnown = known.some(({ side }) => side === "now");
		const showsOwn = isOwn || !isKnown;
		const rows = known.map((part) => {
			const chosen = part.side === "now" && !showsOwn;
			return row(part.key, part.label, {
				before: outline(part.label),
				chosen,
				does() {
					isOwn = false;
					if (part.side === "now") draw();
					else press(part.key);
				},
			});
		});
		rows.push(
			row("own", say("Own size", "Ukuran sendiri"), {
				before: outline(""),
				chosen: showsOwn,
				does() {
					isOwn = true;
					draw();
					card.querySelector('[data-key="width"]').focus();
				},
			}),
		);
		for (const one of rows) if (one.ariaCurrent) one.append(sign("check"));
		if (showsOwn) rows.push(make("div", { className: "pair" }, side("width"), make("span", { textContent: "×" }), side("height")));
		return make("section", {}, make("h3", { textContent: say("Shape of the frame", "Bentuk frame") }), ...rows);
	}

	function side(key) {
		const { label, side: now, least, most } = parts.get(key);
		const input = make("input", { type: "number", min: least, max: most, step: 2, value: now, ariaLabel: label });
		input.dataset.key = key;
		input.addEventListener("change", () => (input.value && input.value !== now ? typed(key, input.value) : (input.value = now)));
		return input;
	}

	function behind() {
		const made = make("section", {}, folds("back", title("back"), isBack, () => {
			isBack = !isBack;
			draw();
		}));
		if (!isBack) return made;
		const color = parts.get("back_color");
		const isBlurred = is("back:blur");
		const much = Number(parts.get("back_blur")?.side);
		const softly = BLURS.map(([value, name]) => {
			const button = make("button", { type: "button", textContent: name(), ariaPressed: String(isBlurred && much === value) });
			button.dataset.key = `blur ${value}`;
			button.addEventListener("click", () => typed("back_blur", value));
			return button;
		});
		const now = isBlurred ? "" : (color.side ?? "").toLowerCase();
		const colors = COLORS.map((value) => {
			const button = make("button", { type: "button", className: "color", ariaLabel: value, ariaPressed: String(now === value) });
			button.dataset.key = `color ${value}`;
			button.style.background = value;
			button.addEventListener("click", () => typed("back_color", value));
			return button;
		});
		const other = make("input", { type: "color", value: /^#[0-9a-f]{6}$/.test(now) ? now : "#000000", ariaLabel: color.label });
		other.dataset.key = "back_color";
		other.addEventListener("change", () => typed("back_color", other.value));
		made.append(make("p", { textContent: "Blur" }), make("div", { className: "soft" }, ...softly), make("p", { textContent: say("Colors", "Warna") }), make("div", { className: "colors" }, ...colors, other));
		return made;
	}

	function draw() {
		if (!parts.size) return;
		const at = card.contains(document.activeElement) ? document.activeElement.dataset.key : null;
		const { scrollTop } = card;
		card.ariaLabel = say("Scenes, frame and project settings", "Scene, frame, dan pengaturan proyek");
		const rates = all("rate:");
		const purposes = all("for:");
		card.replaceChildren(
			scenes(),
			// Inside of a compound clip only the scenes show: the rest is about one that plays by itself.
			...(rates.length
				? [
						make("section", {}, choice("rates", title("rates"), rates.map(({ key, label }) => [key, label]), rates.find(({ side }) => side === "now")?.key, press)),
						sizes(),
						behind(),
						make(
							"section",
							{},
							choice("purposes", say("Project mode", "Mode proyek"), [...purposes.map(({ key }) => [key, key === "for:editing" ? "Editing" : "Creating"]), ["", say("No mode", "Tanpa mode")]], purposes.find(({ side }) => side === "now")?.key ?? "", (key) => {
								// The one that is on is pressed once more to be without any. Somebody else may have done that just now.
								const pressed = key || purposes.find(({ side }) => side === "now")?.key;
								if (pressed) press(pressed);
							}),
						),
					]
				: []),
		);
		card.scrollTop = scrollTop;
		if (at) card.querySelector(`[data-key="${CSS.escape(at)}"]`)?.focus();
		place();
	}

	/** Under its button, and inside of the window. */
	function place() {
		const button = document.querySelector('#head [data-key="frame"]')?.getBoundingClientRect();
		const { width } = card.getBoundingClientRect();
		const top = Math.round((button?.bottom ?? 40) + 6);
		Object.assign(card.style, { left: `${Math.round(Math.max(8, Math.min(button?.left ?? 8, innerWidth - width - 8)))}px`, top: `${top}px`, maxHeight: `${innerHeight - top - 8}px` });
	}

	card.addEventListener("toggle", ({ newState }) => {
		if (newState === "open") return;
		isOpen = false;
		turn++;
		parts = new Map();
		card.replaceChildren();
		surface.focus({ preventScroll: true });
		setTimeout(wake);
	});
	// What is typed here is no key of the editor.
	card.addEventListener("keydown", (event) => event.key !== "Escape" && !event.ctrlKey && !event.metaKey && event.stopPropagation());
	window.addEventListener("resize", () => isOpen && place());
	// A step of the person or of anybody else changes what it says.
	onFrame(() => {
		if (!isOpen || isNaming || stateNow() === of) return;
		of = stateNow();
		setTimeout(read);
	});
	// A press on its own button while it is open only closes it, and the browser does that.
	let closes = false;
	window.addEventListener("pointerdown", ({ target }) => (closes = isOpen && Boolean(target.closest?.('#head [data-key="frame"]'))), true);

	return () => {
		if (closes) return (closes = false);
		if (isOpen) return card.hidePopover();
		isOpen = true;
		isNaming = isOwn = isBack = false;
		card.showPopover();
		read();
	};
}
