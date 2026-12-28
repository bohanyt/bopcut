// Plays the program for people that somebody installs (server/matte-http.js): what is white in the video is a person.
import { spawnSync } from "node:child_process";
import { parseArgs } from "node:util";

const { values } = parseArgs({ options: { in: { type: "string" }, matte: { type: "string" } } });
const { status } = spawnSync("ffmpeg", ["-v", "error", "-y", "-i", values.in, "-vf", "format=gray,format=yuv420p", "-c:v", "libx264", "-preset", "veryfast", "-crf", "12", values.matte], { stdio: ["ignore", "inherit", "inherit"] });
process.exit(status ?? 1);
