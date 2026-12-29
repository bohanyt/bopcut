// The projects of this page's server, for the page of projects: each opens, is saved as one file, or is deleted
// (server/projects-http.js). A page that came from no such server has none.
import { openId, projectsAddress, sharedSeat } from "./projects.js";
import { sign } from "./signs.js";
import { say } from "./words.js";

const make = (tag, properties = {}, ...inside) => {
	const made = Object.assign(document.createElement(tag), properties);
	made.append(...inside);
	return made;
};

/** The projects as `{ id, name, changed, seconds, width, height, picture }`, the one changed last first. Null without a server. */
export async function serverProjects() {
	try {
		const response = await fetch(`${projectsAddress()}?names=1`, { cache: "no-store" });
		return response.ok ? ((await response.json()).projects ?? null) : null;
	} catch {
		return null;
	}
}

/** How wide and high the room of a picture is, in points: a project stands in it in its own shape. */
const ROOM = [72, 44];
/** Shapes that have a name people know. */
const SHAPES = [[16, 9], [9, 16], [1, 1], [4, 5], [5, 4], [4, 3], [3, 4], [2, 3], [3, 2], [21, 9]];

const shapeOf = (width, height) => SHAPES.find(([a, b]) => Math.abs(width / height / (a / b) - 1) < 0.005)?.join(":") ?? `${width} × ${height}`;

/** Minutes and seconds, with the hours before them when there are any. */
export function lengthOf(seconds) {
	const whole = Math.round(seconds);
	const parts = [Math.floor(whole / 60) % 60, whole % 60].map((part) => String(part).padStart(2, "0"));
	return whole < 3600 ? parts.join(":").replace(/^0/, "") : [Math.floor(whole / 3600), ...parts].join(":");
}

/** The picture of a project, or a quiet field of its shape. It says nothing that the line does not. */
function pictureOf(address, { width, height, picture }) {
	const shape = width > 0 && height > 0 ? width / height : 16 / 9;
	const wide = Math.min(ROOM[0], ROOM[1] * shape);
	const frame = make("span", { className: "frame" });
	frame.style.width = `${Math.max(12, Math.round(wide))}px`;
	frame.style.height = `${Math.max(12, Math.round(wide / shape))}px`;
	if (picture !== undefined) {
		const image = make("img", { alt: "", loading: "lazy", decoding: "async", draggable: false });
		image.addEventListener("error", () => image.remove());
		image.src = `${address}/picture?v=${picture}`;
		frame.append(image);
	}
	return make("span", { className: "picture" }, frame);
}

/**
 * One line of the list: its picture, its name over its length, shape and day, and a button that saves it, or else `side`. `gone()` is called when the project was deleted, `fails(why)` when something
 * did not work.
 */
export function projectLine(project, { side, gone, fails }) {
	const { id, name, changed, seconds, width, height } = project;
	const address = `${projectsAddress()}/${encodeURIComponent(id)}`;
	const isOpen = sharedSeat() && id === openId();
	const when = (how) => new Intl.DateTimeFormat(document.documentElement.lang, how).format(new Date(changed));
	const link = make("a", { href: `?shared=${encodeURIComponent(id)}`, className: "label", textContent: name });
	if (isOpen) link.ariaCurrent = "page";
	const button = (drawn, label, does) => {
		const made = make("button", { type: "button", className: "signed", ariaLabel: `${label}: ${name}` }, sign(drawn));
		made.dataset.tip = label;
		made.addEventListener("click", () => Promise.resolve(does()).catch((error) => fails(error.message)));
		return made;
	};
	const save = button("save", say("Save as a file", "Simpan jadi file"), async () => {
		// The file has what the server has.
		if (isOpen) await sharedSeat().settled();
		make("a", { href: `${address}/file`, download: "" }).click();
	});
	const tools = make("span", { className: "tools" }, ...(side ? [] : [save]));
	const facts = make("span", { className: "facts" });
	if (seconds > 0) facts.append(make("span", { textContent: lengthOf(seconds) }));
	if (width > 0 && height > 0) facts.append(make("span", { textContent: shapeOf(width, height) }));
	// The hour goes where there is little room.
	if (changed) facts.append(make("time", { dateTime: changed }, when({ dateStyle: "medium" }), make("span", { className: "hour", textContent: when({ timeStyle: "short" }) })));
	const line = make("li", { className: "project" }, pictureOf(address, project), make("span", { className: "about" }, link, facts), ...(side ? [make("span", { className: "side", textContent: side })] : []), tools);
	if (isOpen) return line;

	const shown = [...line.childNodes];
	const remove = async () => {
		const response = await fetch(address, { method: "DELETE" });
		const { ok, why } = await response.json();
		if (!ok) throw Error(why);
		gone();
	};
	const ask = button("delete", say("Delete", "Hapus"), () => {
		const keep = make("button", { type: "button", textContent: say("Keep", "Batal") });
		const sure = make("button", { type: "button", className: "bad", textContent: say("Delete", "Hapus") });
		keep.addEventListener("click", () => {
			line.replaceChildren(...shown);
			ask.focus();
		});
		sure.addEventListener("click", () => {
			line.inert = true;
			remove().catch((error) => {
				line.inert = false;
				line.replaceChildren(...shown);
				fails(error.message);
			});
		});
		line.replaceChildren(make("span", { className: "label", textContent: say(`Delete ${name} for good?`, `Hapus ${name} selamanya?`) }), keep, sure);
		keep.focus();
	});
	tools.append(ask);
	return line;
}
