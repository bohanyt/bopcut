// Beside the row while a cut rolls or a clip slips or slides: the pictures that meet there, how far it went and what
// stops it (editor/cut_view.blood). Each picture has a video of its own, which is there only as long as it is shown.
import { send } from "./bridge.js";
import { pictures } from "./draw/pictures.js";
import { openVideo, showFrame, withFrame } from "./frames.js";
import { lightOf, media } from "./media.js";

/** After a key it stays this long, in milliseconds. */
const STAYS = 1500;
/** The height of the pictures: of two, and of the four while a clip slides. */
const [PAIR, FOUR] = [120, 90];
/** Between it and the row, and what it keeps from the edges of the window. */
const GAP = 8;
/** Its own padding at both sides, and the room between the pictures. */
const [SIDES, BETWEEN] = [18, 4];

const make = (tag, properties = {}, ...inside) => {
	const made = Object.assign(document.createElement(tag), properties);
	made.append(...inside);
	return made;
};

/** One picture, which always goes on to the second that was asked for last. */
class Still {
	#video = null;
	#url = "";
	#busy = false;
	#closed = false;

	constructor() {
		this.canvas = make("canvas");
		this.label = make("span");
		this.name = make("b");
		this.box = make("figure", {}, this.canvas, this.name, this.label);
	}

	show({ label, name, media: id, at }, high) {
		const file = media.get(id);
		const isSeen = !!file?.url && file.what !== "sound";
		const shape = isSeen && file.width > 0 && file.height > 0 ? Math.min(2.4, Math.max(0.5, file.width / file.height)) : 16 / 9;
		const sharp = Math.min(2, devicePixelRatio);
		const [width, height] = [Math.round(high * shape * sharp), Math.round(high * sharp)];
		if (this.canvas.width !== width || this.canvas.height !== height) Object.assign(this.canvas, { width, height });
		this.box.style.width = this.canvas.style.width = `${high * shape}px`;
		this.canvas.style.height = `${high}px`;
		this.label.textContent = label;
		this.name.textContent = isSeen ? "" : name;
		this.wanted = isSeen ? { id, file, at } : null;
		if (!isSeen) this.canvas.getContext("2d").clearRect(0, 0, width, height);
		this.#go();
		return high * shape;
	}

	async #go() {
		if (this.#busy) return;
		this.#busy = true;
		while (this.wanted && !this.#closed) {
			const { file, at } = this.wanted;
			const { canvas } = this;
			const key = `${file.film?.first} ${file.what === "image" ? 0 : at} ${canvas.width} ${canvas.height}`;
			if (key === this.done) break;
			this.#near(file, at);
			try {
				if (file.what === "video") await this.#frame(file, at);
				else if (file.what !== "model") await withFrame(file, at, (paint) => paint(canvas.getContext("2d"), canvas.width, canvas.height));
			} catch {
				// The small picture of the strip stays.
			}
			this.done = key;
		}
		this.#busy = false;
		if (this.#closed) this.#letGo();
	}

	/** The picture that the timeline has of about then, until the right one is there. */
	#near({ film, seconds }, at) {
		if (!film?.count || this.#video) return;
		const found = pictures.get(film.first + Math.min(film.count - 1, Math.max(0, Math.floor((at / seconds) * film.count))));
		if (found) this.canvas.getContext("2d").drawImage(found, 0, 0, this.canvas.width, this.canvas.height);
	}

	async #frame(file, at) {
		const url = file.light ? lightOf(file.url) : file.url;
		if (this.#url !== url) {
			this.#letGo();
			this.#url = url;
			this.#video = await openVideo(url);
		}
		// It did not open the time before.
		if (!this.#video) return;
		await showFrame(this.#video, at);
		const { canvas } = this;
		canvas.getContext("2d").drawImage(this.#video, 0, 0, canvas.width, canvas.height);
	}

	#letGo() {
		this.#video?.removeAttribute("src");
		this.#video?.load();
		this.#video = null;
		this.#url = "";
	}

	close() {
		this.#closed = true;
		if (!this.#busy) this.#letGo();
	}
}

export function cutView(surface) {
	const row = make("div", { className: "stills", ariaHidden: "true" });
	const [name, place, moved, stops] = [make("span"), make("span"), make("strong"), make("p")];
	const box = make("div", { id: "cut-view", hidden: true }, row, make("header", {}, name, place), moved, stops);
	box.role = "status";
	document.body.append(box);
	let stills = [];
	let turn = 0;
	let timer = 0;
	/** What the line with news says of the same, which is not said twice. */
	let covered = null;
	let last = "";
	/** So that the same news can come again later, as the line itself does it (chrome.js). */
	const forget = () => covered && last === covered && send({ kind: "note", text: "" });

	function hide() {
		clearTimeout(timer);
		box.hidden = true;
		for (const still of stills) still.close();
		stills = [];
		row.replaceChildren();
	}

	/** `view` is what the interface gave, or nothing. Answers the news that are left to show. */
	return (view, news) => {
		last = news;
		const isOld = view && view.turn > 0 && view.turn === turn && box.hidden;
		if (!view || isOld) {
			if (!box.hidden) {
				hide();
				if (news === covered) setTimeout(forget);
			}
			if (news && news === covered) return "";
			covered = null;
			return news;
		}
		// What is said while the card of a key still stands is about something else.
		const isOther = view.turn > 0 && view.turn === turn && news !== covered;
		if (!isOther) covered = news;
		if (view.turn > 0 && view.turn !== turn) {
			clearTimeout(timer);
			timer = setTimeout(() => (hide(), forget()), STAYS);
		} else if (!view.turn) clearTimeout(timer);
		turn = view.turn;
		box.hidden = false;
		// While it is dragged nobody can listen to every frame.
		box.ariaLive = turn ? "polite" : "off";
		name.textContent = view.name;
		place.textContent = view.place;
		moved.textContent = view.moved;
		stops.textContent = view.stops;
		// Sounds and texts have no picture: how far it went says it all.
		const shots = view.shots.some(({ media: id }) => media.get(id)?.url && media.get(id).what !== "sound") ? view.shots : [];
		while (stills.length > shots.length) stills.pop().close();
		while (stills.length < shots.length) stills.push(new Still());
		if (row.childElementCount !== stills.length) row.replaceChildren(...stills.map((still) => still.box));
		const room = innerWidth - 2 * GAP - SIDES - BETWEEN * Math.max(0, shots.length - 1);
		const high = Math.min(shots.length > 2 ? FOUR : PAIR, room / (shots.length * (16 / 9) || 1));
		stills.forEach((still, i) => still.show(shots[i], high));
		const { left, top } = surface.getBoundingClientRect();
		const { offsetWidth: wide, offsetHeight: tall } = box;
		const above = top + view.top - GAP - tall;
		box.style.left = `${Math.max(GAP, Math.min(innerWidth - wide - GAP, left + view.x - wide / 2))}px`;
		// Over the row, or under it where there is no room over it.
		box.style.top = `${above >= 0 || top + view.bottom + GAP + tall > innerHeight ? Math.max(0, above) : top + view.bottom + GAP}px`;
		return isOther ? news : "";
	};
}
