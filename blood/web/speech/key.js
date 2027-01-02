// Asks for the key of a service that writes down what is said, where somebody wants one. It goes to the editor's own
// server and is not seen here again.

/** Where one gets a key for words. */
export const KEYS = [["Groq", "https://console.groq.com/keys"], ["Google", "https://aistudio.google.com/apikey"], ["OpenRouter", "https://openrouter.ai/settings/keys"]];

const make = (tag, properties = {}, ...inside) => {
	const made = Object.assign(document.createElement(tag), properties);
	made.append(...inside);
	return made;
};

/** "Get a key: Groq, Google, OpenRouter", as links. */
export const whereKeys = (say) =>
	make("p", {}, say("Get a key: ", "Ambil API key: "), ...KEYS.flatMap(([name, href], i) => [...(i ? [", "] : []), make("a", { href, target: "_blank", rel: "noreferrer", textContent: name })]));

/** A field for the key. `save(key)` keeps and tries it, or fails with the reason; `done()` is called once it works. */
export function keyForm({ say, save, done }) {
	const key = make("input", { type: "password", id: "speech-key", autocomplete: "off", spellcheck: false, ariaLabel: say("Your key", "API key kamu"), placeholder: say("Your key", "API key kamu") });
	const go = make("button", { type: "submit", textContent: say("Save", "Simpan") });
	const why = make("p", { hidden: true });
	why.setAttribute("role", "alert");
	const form = make("form", { className: "key" }, make("p", { textContent: say("Or use a key and skip the download. The sound then goes to that service.", "Atau pakai API key, tanpa download. Suaranya dikirim ke layanan itu.") }), make("div", {}, key, go), why, whereKeys(say));
	form.addEventListener("submit", async (event) => {
		event.preventDefault();
		const text = key.value.trim();
		if (!text) return key.focus();
		go.disabled = true;
		why.hidden = true;
		try {
			await save(text);
			done();
		} catch (error) {
			why.textContent = error.message;
			why.hidden = false;
			go.disabled = false;
			key.select();
		}
	});
	return form;
}
