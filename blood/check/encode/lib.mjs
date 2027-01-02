// What run.mjs and measure.mjs share: a server with the encoder of a card and a comparison of films with what went in.
import { spawn } from "node:child_process";
import { join } from "node:path";
import { encodesHandler } from "../../server/encode/encode.js";
import { listen } from "../../server/encode/socket.js";
import { foreign, notLocal } from "../../server/http.js";

/**
 * A `/compare` takes the pictures of a film as NV12 and answers `{ ssim: [0.99, …] }`, one for each film of `folder`, over all
 * of its pictures. A film with one picture more or less gets null.
 */
function comparing(request, socket, folder, ffmpeg) {
	const { searchParams } = new URL(request.url, "http://server");
	const [width, height, fps] = ["width", "height", "fps"].map((name) => Number(searchParams.get(name)));
	const films = searchParams.get("films").split(",");
	const size = (width * height * 3) / 2;
	const many = films.length;
	const filter = [
		`[0:v]setpts=N,settb=1/1000,split=${many}${films.map((_, i) => `[in${i}]`).join("")}`,
		...films.map((_, i) => `[${i + 1}:v]setpts=N,settb=1/1000,format=nv12,setparams=range=tv[out${i}];[in${i}]setparams=range=tv[was${i}];[out${i}][was${i}]ssim=shortest=0:repeatlast=0[seen${i}]`),
	].join(";");
	const words = ["-hide_banner", "-nostats", "-f", "rawvideo", "-pix_fmt", "nv12", "-video_size", `${width}x${height}`, "-framerate", String(fps), "-i", "pipe:0", ...films.flatMap((name) => ["-i", join(folder, name)]), "-filter_complex", filter, ...films.flatMap((_, i) => ["-map", `[seen${i}]`, "-f", "null", "-"])];
	const child = spawn(ffmpeg(), words, { windowsHide: true, stdio: ["pipe", "ignore", "pipe"] });
	let said = "";
	let came = 0;
	child.stderr.on("data", (part) => (said += part));
	child.stdin.on("error", () => {});
	const way = listen(request, socket, {
		bytes(part) {
			const whole = Math.floor(came / size);
			came += part.length;
			const isNext = Math.floor(came / size) > whole;
			child.stdin.write(part, () => isNext && way.send("{}"));
		},
		text: () => child.stdin.end(),
		over: () => child.kill("SIGKILL"),
	});
	child.once("close", (code) => {
		const all = [...said.matchAll(/Parsed_ssim_(\d+).* All:([\d.]+|inf)/g)].sort((a, b) => a[1] - b[1]).map(([, , value]) => Number(value));
		way.send(JSON.stringify(all.length === many ? { ssim: all } : { why: `FFmpeg could not compare (${code}): ${said.slice(-800)}` }));
		way.close();
	});
	way.send("{}");
}

/** For the "upgrade" of a server: `encodes` at `/encode`, and `/compare` with the films of `folder`. */
export function upgradeWith(encodes, { folder, ffmpeg = () => "ffmpeg", say }) {
	const encode = encodesHandler(encodes, { may: (request) => !notLocal(request) && !foreign(request), say });
	return (request, socket) => encode(request, socket) || (new URL(request.url, "http://server").pathname === "/compare" ? comparing(request, socket, folder, ffmpeg) : socket.destroy());
}
