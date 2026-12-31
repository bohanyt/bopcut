// A service that hears in place of the model on this computer, when the person gave a key for one (Setup): the server
// has the key and asks (../../server/speak.js), the page sends a stretch of sound at a time.
import { wavOf } from "../wav.js";
import { RATE } from "./model.js";

/**
 * What `Speech` takes as `service`. `address` is where the server has it, `/speak`; `refused(why)` makes the error of a
 * refusal in the language of the page.
 */
export const serviceAt =
	(address, { fetch = globalThis.fetch.bind(globalThis), refused = Error } = {}) =>
	async () => {
		const state = await fetch(`${address}/words`, { cache: "no-store" })
			.then((answer) => (answer.ok ? answer.json() : null))
			.catch(() => null);
		if (!state?.by) return null;
		return {
			name: state.name,
			async hear(sound, { language, names, signal }) {
				const asked = new URLSearchParams({ ...(language && { language }), ...(names && { names: names.slice(0, 800) }) });
				const answer = await fetch(`${address}/hear?${asked}`, { method: "POST", signal, headers: { "content-type": "audio/wav" }, body: wavOf(sound, RATE) });
				const said = await answer.json().catch(() => ({}));
				if (!answer.ok || !said.ok) throw refused(said.why ?? `The editor's server answered ${answer.status}.`);
				return said.segments;
			},
		};
	};
