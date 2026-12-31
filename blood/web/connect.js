// How a program with an AI gets into this editor: a line to say to it, the address for its settings, or a file that a
// chat program opens. The page only shows them; who calls is an agent like any other (server/agent-http.js).
import { say } from "./words.js";

const make = (tag, properties = {}, ...inside) => {
	const made = Object.assign(document.createElement(tag), properties);
	made.append(...inside);
	return made;
};

/** Text to take along: pressing the button copies it. */
function copied(text, name) {
	const code = make("code", { textContent: text });
	const button = make("button", { type: "button", textContent: say("Copy", "Salin"), ariaLabel: `${say("Copy", "Salin")}: ${name}` });
	button.addEventListener("click", async () => {
		try {
			await navigator.clipboard.writeText(text);
			button.textContent = say("Copied", "Tersalin");
			setTimeout(() => (button.textContent = say("Copy", "Salin")), 2000);
		} catch {
			// Not let at the clipboard: marked, so Ctrl+C takes it.
			getSelection().selectAllChildren(code);
		}
	});
	return make("div", { className: "copy" }, code, button);
}

/** Opens the window. `at` is the editor's address, as "http://127.0.0.1:4870". `now`: what is known of a program that is here, first. */
export function showConnect(at, now = "") {
	const title = make("h2", { id: "connect-title", textContent: say("Let an AI edit too", "Biar AI ikut mengedit") });
	const part = (name, ...inside) => make("section", {}, make("h3", { textContent: name }), ...inside);
	const [talk, server] = [say("Say this to it", "Bilang ini ke AI-nya"), say("If it asks for an MCP server", "Kalau diminta server MCP")];
	const address = `${at}/agent/mcp`;
	const close = make("button", { type: "button", className: "later", textContent: say("Close", "Tutup") });
	const dialog = make(
		"dialog",
		{ id: "connect" },
		title,
		...(now ? [make("p", { className: "now", textContent: now })] : []),
		make("p", { textContent: say("It sees your projects and changes them while you watch. The editor has to be open.", "AI-nya melihat proyekmu dan mengubahnya sambil kamu lihat. Editornya harus terbuka.") }),
		part(talk, copied(say(`Edit my video in bopcut. ${at}/agent tells you how.`, `Edit videoku di bopcut. Caranya ada di ${at}/agent`), talk)),
		part(server, copied(address, server), copied(JSON.stringify({ mcpServers: { bopcut: { type: "http", url: address } } }), say("settings", "pengaturan"))),
		part(
			say("If it is a chat app on the desktop", "Kalau itu aplikasi chat di desktop"),
			make("p", {}, make("a", { href: new URL("../bopcut.mcpb", import.meta.url).href, download: "bopcut.mcpb", textContent: say("Download the extension", "Unduh ekstensinya") }), say(", then open the file with that app.", ", lalu buka filenya dengan aplikasi itu.")),
		),
		make("footer", {}, close),
	);
	dialog.setAttribute("aria-labelledby", title.id);
	close.addEventListener("click", () => dialog.close());
	dialog.addEventListener("click", (event) => event.target === dialog && dialog.close());
	dialog.addEventListener("close", () => dialog.remove());
	document.body.append(dialog);
	dialog.showModal();
}
