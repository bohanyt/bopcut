// "Follow the face…" from the menu of a clip or its quick tools: the next click in the picture of the clip says where the
// nose is. What has to be measured then goes the way of all messages (needs.js).
import { send } from "./bridge.js";
import { pick } from "./over.js";
import { panelDid } from "./wants.js";
import { say } from "./words.js";

const note = (text) => send({ kind: "note", text });

export function pickNose(clip) {
	note(say("Click the nose in the picture. Esc stops it.", "Klik hidungnya di gambar. Esc untuk berhenti."));
	pick({
		element: document.getElementById("preview"),
		clip,
		done: (text) => panelDid({ place: "settings", feature: "place", does: "typed", key: `face:${clip}`, text, held: false }),
		ends: () => note(""),
	});
}
