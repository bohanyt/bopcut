// Fetch a section (or one frame) of an online video into AGENT_FILES_ROOT/retrieved/, without the editor.
//
//   bun apps/web/scripts/retrieve.ts section <url> [--start T] (--end T | --duration T) [--height N] [--audio-only]
//   bun apps/web/scripts/retrieve.ts section <url> --last T          (of a live stream that is still running)
//   bun apps/web/scripts/retrieve.ts info <url>                      (title, length; how far back a running stream goes)
//   bun apps/web/scripts/retrieve.ts frame <url> [--at T] [--width N]
//   bun apps/web/scripts/retrieve.ts search <query> [--limit N]      (videos by keywords, nothing downloaded)
//
// T is seconds, 1:02:03 or 1h2m3s; --start/--at default to the link's own t=. Prints the result as JSON:
// use its `path` as a draft or bundle asset path. Settings come from the environment or apps/web/.env.local
// (AGENT_FILES_ROOT, AGENT_WORKSPACE, BOPENCUT_YTDLP, BOPENCUT_FFMPEG, ...; see AGENT.md).
import path from "node:path";
import { loadEnvLocal, retrievalOptions, runRetrievalCli } from "./retrieval-cli";
import { handleRetrieve } from "../src/retrieval/server";

const webDir = path.resolve(import.meta.dir, "..");

function usage(message?: string): never {
	if (message) console.error(message);
	console.error("usage: retrieve.ts section <url> [--start T] (--end T | --duration T) [--height N] [--audio-only]");
	console.error("       retrieve.ts section <url> --last T   (a running live stream)");
	console.error("       retrieve.ts info <url>");
	console.error("       retrieve.ts frame <url> [--at T] [--width N]");
	console.error("       retrieve.ts search <query> [--limit N]");
	process.exit(2);
}

loadEnvLocal(path.join(webDir, ".env.local"));
const workspace = path.resolve(process.env.AGENT_WORKSPACE ?? path.join(webDir, "..", "..", "workspace"));
const filesRoot = path.resolve(process.env.AGENT_FILES_ROOT ?? workspace);

const { args, timeout } = retrievalOptions(process.argv.slice(2), usage);
if (args[0] === "search") {
	const words: string[] = [];
	let limit: number | undefined;
	for (let i = 1; i < args.length; i++) {
		if (args[i] === "--limit") limit = Number(args[++i] ?? usage("--limit needs a number"));
		else if (args[i].startsWith("--")) usage(`unknown option: ${args[i]}`);
		else words.push(args[i]);
	}
	if (!words.length) usage("missing <query>");
	// Prints the answer and exits.
	await runRetrievalCli(timeout, (signal) => handleRetrieve({ kind: "search", query: words.join(" "), ...(limit !== undefined && { limit }) }, { filesRoot, signal }));
}
const [kind, url, ...rest] = args;
if (kind !== "section" && kind !== "frame" && kind !== "info") usage();
if (!url) usage("missing <url>");

const options: Record<string, string | boolean> = {};
for (let i = 0; i < rest.length; i++) {
	const flag = rest[i];
	if (!flag.startsWith("--")) usage(`unexpected argument: ${flag}`);
	const name = flag.slice(2);
	if (name === "audio-only") options.audioOnly = true;
	else if (["start", "end", "duration", "last", "height", "at", "width"].includes(name)) {
		const value = rest[++i];
		if (value === undefined) usage(`${flag} needs a value`);
		options[name] = value;
	} else usage(`unknown option: ${flag}`);
}

const body =
	kind === "info" ? { kind, url }
		: kind === "section"
		? { kind, url, start: options.start, end: options.end, duration: options.duration, last: options.last, height: options.height, audioOnly: options.audioOnly }
		: { kind, url, time: options.at, width: options.width };
await runRetrievalCli(timeout, (signal) => handleRetrieve(body, { filesRoot, signal }));
