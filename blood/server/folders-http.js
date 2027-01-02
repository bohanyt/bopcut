// The folders of files a person opens, over HTTP, for the pages of this same server on this computer.
//
//   GET  {prefix}             the opened folders: { ok: true, folders: [{ path, name }] }
//   GET  {prefix}?in=PATH     what lies in one of them, or in a folder below it: { ok: true, path,
//                             entries: [{ name, path, kind, bytes }], more }. `kind` is folder, video,
//                             audio or image; other files are left out; `more` counts what is not told
//   POST {prefix}             {"choose":true}   this computer's own window to choose a folder. The
//                                               answer comes when the person chose: `opened` is the
//                                               path, or null when they closed the window
//                             {"open":PATH}     opens it
//                             {"close":PATH}    closes it
//
// The `path` of an entry goes to {"do":"add","path":…} of media-http.js as it is.
//
// Opening a folder lets everything in it be brought into a project, also by an agent. So only the
// page does it, for the person: a request without the `Origin` a browser puts on it is refused, and
// no call of the agents leads here.

import { execFile } from "node:child_process";
import { basename, isAbsolute } from "node:path";
import { notLocal } from "./agent-http.js";
import { foreign } from "./http.js";
import { messageOf, refuse, say } from "./media-http.js";

/** How long the window to choose a folder may stay open. */
const PATIENCE = 10 * 60000;
const TITLE = "Open a folder of files";
/** What may stand in the title of a window: it goes into a line of a program. */
const plain = (title) => title.replace(/[^\p{L}\p{N} .,-]/gu, "");

/** The programs that show this system's window, in the order to try them. */
function windows(platform, title) {
	if (platform === "win32") {
		// The window belongs to one that stays on top: otherwise it can open behind the browser.
		const script = [
			"[Console]::OutputEncoding = New-Object System.Text.UTF8Encoding $false",
			"Add-Type -AssemblyName System.Windows.Forms",
			"$top = New-Object System.Windows.Forms.Form -Property @{ TopMost = $true; ShowInTaskbar = $false }",
			`$ask = New-Object System.Windows.Forms.FolderBrowserDialog -Property @{ Description = '${title}' }`,
			"if ($ask.ShowDialog($top) -eq 'OK') { [Console]::Out.Write($ask.SelectedPath) }",
		].join("; ");
		return [["powershell.exe", ["-NoProfile", "-NonInteractive", "-STA", "-Command", script]]];
	}
	if (platform === "darwin") return [["osascript", ["-e", `POSIX path of (choose folder with prompt "${title}")`]]];
	return [
		["zenity", ["--file-selection", "--directory", `--title=${title}`]],
		["kdialog", ["--getexistingdirectory", "--title", title]],
	];
}

/**
 * Shows this computer's window to choose a folder. Answers its path, null when the person closed the
 * window, or undefined when there is no such window here. `signal` closes it.
 */
export async function chooseFolder({ signal, platform = process.platform, title = TITLE } = {}) {
	for (const [program, words] of windows(platform, plain(title))) {
		const chosen = await new Promise((done) => {
			execFile(program, words, { windowsHide: true, timeout: PATIENCE, signal, encoding: "utf8" }, (error, out) => {
				if (error?.code === "ENOENT") done(undefined);
				else done(error ? null : out.trim() || null);
			});
		});
		if (chosen !== undefined) return chosen;
	}
	return undefined;
}

/**
 * Answers a function `(request, response)` that answers true when the request was for the folders.
 * `files` are the opened folders (files.js). `choose` stands in for the window in checks.
 */
export function foldersHandler({ files }, { prefix = "/folders", choose = chooseFolder } = {}) {
	const base = prefix.replace(/\/+$/, "");
	const all = () => files.folders.map((path) => ({ path, name: basename(path) }));
	let choosing = false;

	const change = async (request, response) => {
		const asked = await messageOf(request, response);
		if (typeof asked.open === "string" && !isAbsolute(asked.open)) return refuse(response, 422, "call", "Send the whole path of the folder.");
		if (typeof asked.open === "string") return say(response, 200, { ok: true, opened: await files.open(asked.open), folders: all() });
		if (typeof asked.close === "string") {
			await files.shut(asked.close);
			return say(response, 200, { ok: true, folders: all() });
		}
		if (asked.choose !== true) return refuse(response, 400, "call", 'Send {"choose":true}, {"open":PATH} or {"close":PATH}.');
		if (choosing) return refuse(response, 409, "again", "A window to choose a folder is open already.");
		choosing = true;
		// The window closes with the page that asked for it.
		const left = new AbortController();
		response.once("close", () => left.abort());
		try {
			const chosen = await choose({ signal: left.signal });
			if (chosen === undefined) return refuse(response, 501, "none", "This computer has no window to choose a folder. Type its path instead.");
			const opened = chosen === null ? null : await files.open(chosen);
			say(response, 200, { ok: true, opened, folders: all() });
		} finally {
			choosing = false;
		}
	};

	return async function handle(request, response) {
		const { pathname, searchParams } = new URL(request.url, "http://server");
		if (pathname !== base && pathname !== `${base}/`) return false;
		try {
			if (notLocal(request)) refuse(response, 403, "call", "Only programs on this computer may ask for this.");
			else if (foreign(request)) refuse(response, 403, "call", "Only this editor's own pages may ask for this.");
			else if (request.method === "GET" && searchParams.has("in")) say(response, 200, { ok: true, path: searchParams.get("in"), ...(await files.look(searchParams.get("in"))) });
			else if (request.method === "GET") say(response, 200, { ok: true, folders: all() });
			else if (request.method !== "POST") refuse(response, 405, "call", "Send GET or POST.", { allow: "GET, POST" });
			else if (!request.headers.origin) refuse(response, 403, "call", "Only the person opens a folder, in the editor.");
			else await change(request, response);
		} catch (error) {
			if (response.headersSent) response.destroy();
			else if (error?.name === "Refusal") refuse(response, error.status ?? (error.kind === "closed" ? 403 : error.kind === "missing" ? 404 : 422), error.kind, error.message);
			else refuse(response, 503, "trouble", `This did not work: ${error?.code ?? error?.message ?? error}`);
		}
		return true;
	};
}
