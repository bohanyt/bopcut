// Sends feedback: the form of the project's own site opens in a window over the editor. It gets the language and the
// colours; nothing of the project goes along unless the person attaches the picture of the preview there.
import { send, wake } from "./bridge.js";
import { sign } from "./signs.js";
import { say } from "./words.js";

const SITE = "https://bopcut.app";
const ISSUES = "https://github.com/bohanyt/bopcut/issues";
/** So long the form may take before the page is offered in a tab of its own. */
const PATIENCE = 15000;

const make = (tag, properties = {}, ...inside) => {
	const made = Object.assign(document.createElement(tag), properties);
	made.append(...inside);
	return made;
};
const linkTo = (href, textContent) => make("a", { href, target: "_blank", rel: "noopener", referrerPolicy: "no-referrer", textContent });

/** `picture()` answers the picture at the playhead as a PNG. Answers what opens the window. */
export function feedbackDialog(surface, picture) {
	const title = make("h2", { id: "feedback-title" });
	const close = make("button", { type: "button", className: "signed" }, sign("close"));
	const about = make("p");
	const place = make("div", { className: "form" });
	const more = make("p", { className: "more" });
	const dialog = make("dialog", { id: "feedback" }, make("header", {}, title, close), about, place, more);
	dialog.setAttribute("aria-labelledby", title.id);
	document.body.append(dialog);
	let frame = null;
	let timer = 0;

	const shut = () => dialog.close();
	close.addEventListener("click", shut);
	dialog.addEventListener("close", () => {
		clearTimeout(timer);
		frame = null;
		place.replaceChildren();
		surface.focus({ preventScroll: true });
		setTimeout(wake);
	});

	window.addEventListener("message", async ({ origin, source, data }) => {
		if (!frame || origin !== SITE || source !== frame.contentWindow || data?.bopcutFeedback !== 1) return;
		const reply = (what) => source.postMessage({ bopcutFeedback: 1, ...what }, SITE);
		if (data.type === "ready") {
			clearTimeout(timer);
			place.classList.remove("comes");
			reply({ type: "hello", canAttachPreview: true });
		} else if (data.type === "size" && data.height > 0) frame.style.height = `${data.height}px`;
		else if (data.type === "preview-request") {
			try {
				reply({ type: "preview", image: await picture() });
			} catch {
				reply({ type: "preview", error: "failed" });
			}
		} else if (data.type === "sent" && Number.isInteger(data.id)) {
			shut();
			send({ kind: "note", text: say(`Feedback sent (#${data.id}). Thank you!`, `Masukan terkirim (#${data.id}). Makasih!`) });
		}
	});

	return () => {
		if (dialog.open) return;
		const lang = document.documentElement.lang === "id" ? "id" : "en";
		const at = (path, more = {}) => `${SITE}${path}?${new URLSearchParams({ from: "app", lang, ...more })}`;
		title.textContent = say("Tell what is missing or broken", "Kasih tahu yang kurang atau rusak");
		close.ariaLabel = close.title = say("Close", "Tutup");
		about.textContent = say(
			"It goes to the people who make this editor. Nothing from your project goes along unless you attach the preview picture.",
			"Sampai ke pembuat editor ini. Isi proyekmu tidak ikut, kecuali kamu lampirkan gambar preview.",
		);
		more.replaceChildren(linkTo(ISSUES, say("Or report a problem on GitHub, in public", "Atau laporkan masalah di GitHub, secara publik")));
		frame = make("iframe", { title: title.textContent, referrerPolicy: "no-referrer", src: at("/embed", { theme: "dark" }) });
		frame.setAttribute("sandbox", "allow-scripts allow-same-origin allow-forms allow-popups allow-popups-to-escape-sandbox");
		place.classList.add("comes");
		place.dataset.says = say("Loading the form…", "Memuat form…");
		place.replaceChildren(frame);
		timer = setTimeout(() => {
			frame = null;
			place.classList.remove("comes");
			place.replaceChildren(
				make("p", { textContent: say("The form could not load. Check your internet connection, or open it in a new tab.", "Form tidak bisa dimuat. Cek koneksi internetmu, atau buka di tab baru.") }),
				linkTo(at("/"), say("Open in a new tab", "Buka di tab baru")),
			);
		}, PATIENCE);
		dialog.showModal();
	};
}
