// The sound of a file as a speech model hears it, for the pages of this same server on this computer:
//
//   GET {prefix}/{project}/{file}?from=0&until=600    16 000 samples a second, one channel, 16 bits
//                                                     with the low byte first, and nothing around them
//
// It begins exactly at `from`: where the file has no sound yet there is silence, so that a word's second
// is that of the file. At most fifteen minutes at once. 501 without FFmpeg: the page then reads the file
// itself. A page that leaves ends FFmpeg.
import { spawn } from "node:child_process";
import { notLocal } from "./agent-http.js";
import { foreign } from "./http.js";
import { refuse } from "./media-http.js";
import { ONLY_MEDIA } from "./only-media.js";

const LONGEST = 15 * 60;

/** What FFmpeg is started with for the sound of `path` from one second to another. */
export const wordsFor = (path, from, until) => [
	"-v", "error", "-nostdin", "-ss", from.toFixed(3), "-t", (until - from).toFixed(3), ...ONLY_MEDIA, "-i", path,
	"-map", "0:a:0", "-vn", "-ac", "1", "-af", "aresample=16000:async=1:first_pts=0", "-f", "s16le", "-",
];

/** Answers a function `(request, response)` that answers true when the request was for the sound of a file. */
export function voiceHandler(agents, { prefix = "/voice", ffmpeg = process.env.BLOOD_FFMPEG || "ffmpeg" } = {}) {
	const { files, outside = files.outside } = agents;
	const base = prefix.replace(/\/+$/, "");
	return async function handle(request, response) {
		const { pathname, searchParams } = new URL(request.url, "http://server");
		if (pathname !== base && !pathname.startsWith(`${base}/`)) return false;
		const no = (...why) => {
			refuse(response, ...why);
			return true;
		};
		try {
			if (notLocal(request)) return no(403, "call", "Only programs on this computer may ask for this.");
			if (foreign(request)) return no(403, "call", "Only this editor's own pages may ask for this.");
			if (request.method !== "GET") return no(405, "call", "Send GET.", { allow: "GET" });
			const [project, id, ...more] = pathname.slice(base.length + 1).split("/").map(decodeURIComponent);
			const from = Number(searchParams.get("from") ?? 0);
			const until = Number(searchParams.get("until") ?? Number.NaN);
			if (!project || !id || more.length) return no(404, "gone", `There is nothing at this address. It is ${base}/PROJECT/FILE.`);
			if (!(from >= 0 && until > from && until - from <= LONGEST)) return no(400, "call", `"from" and "until" are seconds of the file, at most ${LONGEST} apart.`);
			const bin = outside.kept(project, "media");
			const file = (Array.isArray(bin?.files) ? bin.files : []).find((one) => one.id === id);
			if (!file) return no(404, "missing", "There is no such file in this project.");
			if (files.gone({ files: [file] }).length) return no(404, "missing", `"${file.name}" is not where it was.`);
			const path = await files.find(project, file.path).catch((error) => {
				if (error?.name !== "Refusal") throw error;
				return null;
			});
			if (!path) return no(403, "closed", `"${file.name}" lies outside the folders that are opened.`);
			await send(response, ffmpeg, wordsFor(path, from, until), file.name);
		} catch (error) {
			if (response.headersSent) response.destroy();
			else if (error instanceof URIError) refuse(response, 400, "call", "The address can't be read.");
			else refuse(response, 503, "trouble", `The file can't be read now (${error?.code ?? "unknown"}).`);
		}
		return true;
	};
}

/** Sends what FFmpeg writes as it comes. */
function send(response, command, words, name) {
	return new Promise((done) => {
		const run = spawn(command, words, { windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
		let why = "";
		const left = () => run.kill();
		response.on("close", left);
		run.stderr.on("data", (text) => {
			if (why.length < 2000) why += text;
		});
		run.on("error", (error) => {
			response.off("close", left);
			if (!response.headersSent) refuse(response, error.code === "ENOENT" ? 501 : 503, "trouble", error.code === "ENOENT" ? "FFmpeg is not installed." : "FFmpeg could not be started.");
			else response.destroy();
			done();
		});
		run.stdout.on("data", (bytes) => {
			if (!response.headersSent) response.writeHead(200, { "content-type": "application/octet-stream", "cache-control": "no-store", "x-content-type-options": "nosniff", "cross-origin-resource-policy": "same-origin" });
			if (!response.write(bytes)) {
				run.stdout.pause();
				response.once("drain", () => run.stdout.resume());
			}
		});
		run.on("close", (code) => {
			response.off("close", left);
			if (response.destroyed || response.writableEnded) return done();
			if (code === 0) {
				if (!response.headersSent) response.writeHead(200, { "content-type": "application/octet-stream", "content-length": 0, "cache-control": "no-store" });
				response.end();
			} else if (response.headersSent) response.destroy();
			else refuse(response, 422, "call", /matches no streams/.test(why) ? `"${name}" has no sound.` : `The sound of "${name}" can't be read.`);
			done();
		});
	});
}
