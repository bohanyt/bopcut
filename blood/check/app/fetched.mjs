// Fetches FFmpeg the way the editor does on Windows, on a computer that may have another one already:
//   node check/app/fetched.mjs DATA    puts it in DATA/tools
import { existsSync } from "node:fs";
import { delimiter, join } from "node:path";
import { Tools } from "../../app/tools.js";

const [data] = process.argv.slice(2);
const has = (folder) => ["ffmpeg.exe", "ffprobe.exe"].some((name) => existsSync(join(folder, name)));
process.env.PATH = (process.env.PATH ?? "").split(delimiter).filter((folder) => folder && !has(folder)).join(delimiter);
await new Tools({ data }).fetch("ffmpeg");
if (!existsSync(join(data, "tools", "ffmpeg.exe"))) process.exit(1);
