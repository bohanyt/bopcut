// Cutting out (cutout/README.md): the place of its card, and what the card needs of this page. It is all loaded with
// the first press that asks for it.
import { makeRoom, styleFrom } from "./aside.js";
import { report, send, where } from "./bridge.js";
import { addressOf } from "./media.js";
import { unfold } from "./panel.js";
import { keepMask, post, serverAddress } from "./projects.js";
import { heldWhile } from "./updates.js";
import { say } from "./words.js";

let made = null;

/** The card: `cut(got, goOn)`. */
export const cutoutsCard = () =>
	(made ??= makeCard().catch((error) => {
		made = null;
		throw error;
	}));

async function makeCard() {
	const [{ Cutouts }, { cutoutCard }] = await Promise.all([import("./cutout/cutout.js"), import("./cutout/card.js")]);
	for (const file of ["speech/card.css", "cutout/card.css"]) styleFrom(new URL(`./${file}`, import.meta.url).href);
	return cutoutCard({
		room: makeRoom("cutout", () => say("Cut out", "Potong latar")),
		cutouts: new Cutouts({ address: (media) => addressOf("media", media), keep: keepMask, own: (media) => serverAddress("matte", encodeURIComponent(media)), models: new URL("../models/cutout", location.href).pathname, during: (work) => heldWhile("cutout", work) }),
		post,
		/** The box is drawn from the settings of the clip. */
		async box(clip) {
			const { scene } = where();
			await post("cutout.press", { scene, clips: [clip], at: report().playhead, lang: document.documentElement.lang, key: "pick" });
			unfold("looks", "cutout");
			send({ kind: "press", part: "title", key: "looks" });
		},
		say,
		note: (text) => send({ kind: "note", text }),
	});
}
