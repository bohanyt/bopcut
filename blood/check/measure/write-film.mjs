// Writes one of the made-up films with a face as a file, for the checks that play it: key frames every two seconds, others
// that lean on later ones.
//
//   node write-film.mjs "behind something" <where to>.mp4

import { spawn } from "node:child_process";
import { faces, FPS, frameOf, H, W } from "./films.mjs";

const [part, to] = process.argv.slice(2);
const film = Object.entries(faces).find(([name]) => name.includes(part))[1];
const maker = spawn("ffmpeg", ["-hide_banner", "-loglevel", "error", "-y", "-f", "rawvideo", "-pix_fmt", "gray", "-s", `${W}x${H}`, "-r", String(FPS), "-i", "-", "-c:v", "libx264", "-preset", "veryfast", "-crf", "20", "-pix_fmt", "yuv420p", "-g", "60", "-bf", "2", to], { windowsHide: true, stdio: ["pipe", "inherit", "inherit"] });
maker.on("exit", (code) => process.exit(code ?? 1));
for (let i = 0; i < film.count; i++) if (!maker.stdin.write(frameOf(film, i).data)) await new Promise((next) => maker.stdin.once("drain", next));
maker.stdin.end();
