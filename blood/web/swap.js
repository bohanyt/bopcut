// Another file in a clip: "Replace…" in its menu opens a small window with the files of the project, and with one from the
// computer. A file of the bin that is let go over a clip with Alt held goes into it too (drop.js). The package `place`
// does it ("place.swap"), and says what a person should know of it.
import { onMade, send, wake } from "./bridge.js";
import { bringFromFolder, isInFolder } from "./folders.js";
import { media, SECOND } from "./media.js";
import { cannotOpen, isShared, takeIn } from "./projects.js";
import { say } from "./words.js";

/** What can stand in place of something that is seen, and of something that is only heard. */
const KINDS = { picture: ["video", "image"], sound: ["sound", "video"] };
const TYPES = { picture: ["video/*", "image/*"], sound: ["audio/*", "video/*"] };

const note = (text) => send({ kind: "note", text });
const make = (tag, properties = {}, ...inside) => {
	const made = Object.assign(document.createElement(tag), properties);
	made.append(...inside);
	return made;
};

/** Puts a file of the project into a clip: `{ clip }`, or the one at a point of the window, `{ x, y }`. */
export async function swapFor({ clip = "", x = 0, y = 0 }, id) {
	try {
		const file = media.get(isInFolder(id) ? await bringFromFolder(id) : id);
		if (!file) return;
		const { what, info, width, height } = file;
		const facts = {
			media: info.id,
			kind: what,
			name: info.name,
			...((what === "video" || what === "sound") && { length: info.len / SECOND }),
			...(width > 0 && height > 0 && { width, height }),
		};
		send({ kind: "swap", clip, x, y, file: JSON.stringify(facts) });
	} catch (error) {
		note(error.message);
	}
}

/** Answers what opens the window, for a clip that is a "picture" or a "sound". */
export function swapDialog(surface) {
	const title = make("h2", { id: "swap-title" });
	const list = make("div", { className: "files" });
	const none = make("p");
	const cancel = make("button", { type: "button" });
	const other = make("button", { type: "button", className: "other" });
	const form = make("form", { method: "dialog" }, title, list, none, make("div", { className: "buttons" }, cancel, other));
	const dialog = make("dialog", { id: "swap" }, form);
	dialog.setAttribute("aria-labelledby", title.id);
	document.body.append(dialog);
	let clip = "";
	let sort = "picture";

	const shut = () => {
		dialog.close();
		surface.focus({ preventScroll: true });
		setTimeout(wake);
	};
	const fromComputer = () => {
		const input = make("input", { type: "file", accept: [...TYPES[sort], ...(isShared() && sort === "picture" ? [".heic"] : [])].join() });
		const into = clip;
		input.addEventListener("change", async () => {
			const [file] = input.files;
			if (!file) return;
			shut();
			note(say(`Opening ${file.name}`, `Membuka ${file.name}`));
			try {
				const taken = await takeIn(file);
				if (taken) await swapFor({ clip: into }, taken.info.id);
			} catch (error) {
				note(cannotOpen(file.name, error));
			}
		});
		input.click();
	};
	cancel.addEventListener("click", shut);
	other.addEventListener("click", fromComputer);
	dialog.addEventListener("cancel", (event) => {
		event.preventDefault();
		shut();
	});

	onMade(({ ok, name, got }) => {
		// The answer comes in the middle of a frame.
		if (ok && name === "place.typed" && got?.media && got.told && !got.send) setTimeout(note, 0, got.told);
	});

	return (what, ...id) => {
		if (dialog.open) return;
		sort = KINDS[what] ? what : "picture";
		clip = id.join(" ");
		const files = media.all().filter((file) => !file.role && KINDS[sort].includes(file.what));
		title.textContent = say("Replace with", "Ganti dengan");
		list.replaceChildren(
			...files.map(({ info, seconds, what: kind }) => {
				const long = kind === "image" ? say("Picture", "Gambar") : `${Math.round(seconds * 10) / 10} s`;
				const button = make("button", { type: "button" }, make("span", { className: "name", textContent: info.name }), make("span", { className: "side", textContent: long }));
				button.addEventListener("click", () => {
					const into = clip;
					shut();
					swapFor({ clip: into }, info.id);
				});
				return button;
			}),
		);
		list.hidden = !files.length;
		none.hidden = !!files.length;
		none.textContent = say("No other file is in the project yet.", "Belum ada file lain di proyek.");
		cancel.textContent = say("Cancel", "Batal");
		other.textContent = say("From this computer…", "Dari komputer ini…");
		dialog.showModal();
		(list.firstElementChild ?? other).focus();
	};
}
