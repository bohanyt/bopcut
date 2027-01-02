// The made-up files of this check: `node files.mjs FOLDER WORK`. FOLDER is where the editor before this one reads media from,
// WORK its AGENT_WORKSPACE, which gets a font of one's own. Every film says its picture's number in twelve bars, so that
// a picture of another moment is seen, and every picture has another colour in each corner, so that a turned one is.

import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { gunzipSync } from "node:zlib";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { antonAs } from "../lib/anton.mjs";
import { crane, dice, plainBall } from "../space/made-up.mjs";

/** The font of one's own: the editor's Anton under a name nobody knows. */
export const OWN = "Kotak";
/** What a file is called in cases.mjs, and what it is. */
export const FILES = {
	film: ["film.mp4", "video"], tall: ["tall film.mp4", "video"], photo: ["photo.png", "image"], card: ["card.png", "image"], sticker: ["sticker.png", "image"],
	voice: ["voice.wav", "audio"], song: ["song.wav", "audio"], hit: ["hit.wav", "audio"],
	dice: ["dice.glb", "model"], ball: ["ball.glb", "model"], crane: ["crane.glb", "model"], person: ["person.glb", "model"],
};

const ffmpeg = (...args) => execFileSync("ffmpeg", ["-hide_banner", "-loglevel", "error", "-nostdin", "-y", ...args]);
const HD = ["-colorspace", "bt709", "-color_primaries", "bt709", "-color_trc", "bt709"];
const CORNERS = (w, h) => `drawbox=0:0:${w / 4}:${h / 4}:red:t=fill,drawbox=${(w * 3) / 4}:0:${w / 4}:${h / 4}:lime:t=fill,drawbox=0:${(h * 3) / 4}:${w / 4}:${h / 4}:blue:t=fill,drawbox=${(w * 3) / 4}:${(h * 3) / 4}:${w / 4}:${h / 4}:yellow:t=fill,drawgrid=w=${w / 8}:h=${w / 8}:t=4:c=white@0.5`;

export function make(folder, work) {
	mkdirSync(folder, { recursive: true });
	mkdirSync(join(work, "fonts"), { recursive: true });
	const at = (name) => join(folder, FILES[name][0]);
	writeFileSync(join(work, "fonts", "kotak.woff2"), antonAs(OWN));
	if (existsSync(at("person"))) return;
	const film = (name, w, h, ground, seconds) => {
		// Each picture has its number in a band across the middle.
		const number = Array.from({ length: 12 }, (_, i) => `drawbox=${(w / 12) * i}:${h / 2 - 40}:${w / 12 - 4}:80:white:t=fill:enable='mod(floor(n/${2 ** i}),2)'`).join(",");
		ffmpeg("-f", "lavfi", "-i", `color=${ground}:s=${w}x${h}:r=30:d=${seconds},format=gbrp`, "-f", "lavfi", "-i", `aevalsrc='0.3*sin(2*PI*330*t)*(0.4+0.6*gt(mod(t,1),0.5))':s=48000:d=${seconds}`, "-vf", `${CORNERS(w, h)},${number},scale=out_color_matrix=bt709:out_range=tv,format=yuv420p`, ...HD, "-c:v", "libx264", "-preset", "veryfast", "-crf", "12", "-g", "30", "-bf", "2", "-c:a", "aac", "-shortest", at(name));
	};
	film("film", 1280, 720, "0x204060", 12);
	film("tall", 720, 1280, "0x604020", 12);
	const picture = (name, w, h, filter) => ffmpeg("-f", "lavfi", "-i", `color=0x707888:s=${w}x${h},format=rgba`, "-vf", filter, "-frames:v", "1", at(name));
	picture("photo", 1200, 900, CORNERS(1200, 900));
	picture("card", 500, 800, CORNERS(500, 800));
	picture("sticker", 400, 400, `${CORNERS(400, 400)},geq=r='r(X,Y)':g='g(X,Y)':b='b(X,Y)':a='255*lt(hypot(X-200,Y-200),195)'`);
	const sound = (name, seconds, what) => ffmpeg("-f", "lavfi", "-i", `aevalsrc=${what}:s=48000:d=${seconds}`, at(name));
	sound("voice", 12, "'0.35*sin(2*PI*(170+30*sin(2*PI*0.7*t))*t)*pow(abs(sin(2*PI*1.7*t)),2)*gt(mod(t,3),0.5)'");
	sound("song", 30, "'0.4*sin(2*PI*110*t)*exp(-6*mod(t,0.5))+0.1*sin(2*PI*440*t)|0.4*sin(2*PI*110*t)*exp(-6*mod(t,0.5))+0.1*sin(2*PI*660*t)'");
	sound("hit", 1, "'0.9*sin(2*PI*900*t)*exp(-9*t)'");
	writeFileSync(at("dice"), dice());
	writeFileSync(at("ball"), plainBall());
	writeFileSync(at("crane"), crane());
	writeFileSync(at("person"), gunzipSync(readFileSync(new URL("../../web/characters/casual.glb.gz", import.meta.url))));
}

if (process.argv[1] === fileURLToPath(import.meta.url)) make(process.argv[2], process.argv[3]);
