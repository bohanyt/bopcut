// Free images without the editor: search Wikimedia Commons, or the lead images of Wikipedia articles (no
// account or key), and save one image under AGENT_FILES_ROOT so it can be used as a draft or bundle asset
// `path`, with its license and author.
//
//   bun apps/web/scripts/images.ts search <query> [--limit N] [--source commons|wikipedia] [--lang CODE]
//   bun apps/web/scripts/images.ts get <ref> [--width PIXELS]      (ref: a file title from search)
//
// Prints JSON. Settings come from the environment or apps/web/.env.local (AGENT_FILES_ROOT; see AGENT.md).
import path from "node:path";
import { loadEnvLocal, retrievalOptions, runRetrievalCli } from "./retrieval-cli";
import { handleImages } from "../src/retrieval/commons";

const webDir = path.resolve(import.meta.dir, "..");

function usage(message?: string): never {
	if (message) console.error(message);
	console.error("usage: images.ts search <query> [--limit N] [--source commons|wikipedia] [--lang CODE]");
	console.error("       images.ts get <ref> [--width PIXELS]");
	process.exit(2);
}

loadEnvLocal(path.join(webDir, ".env.local"));
const workspace = path.resolve(process.env.AGENT_WORKSPACE ?? path.join(webDir, "..", "..", "workspace"));
const filesRoot = path.resolve(process.env.AGENT_FILES_ROOT ?? workspace);

const { args, timeout } = retrievalOptions(process.argv.slice(2), usage);
const [kind, ...rest] = args;
if (kind !== "search" && kind !== "get") usage();
const words: string[] = [];
let limit: number | undefined;
let width: number | undefined;
let source: string | undefined;
let lang: string | undefined;
for (let i = 0; i < rest.length; i++) {
	if (rest[i] === "--limit") limit = Number(rest[++i] ?? usage("--limit needs a number"));
	else if (rest[i] === "--width") width = Number(rest[++i] ?? usage("--width needs a number"));
	else if (rest[i] === "--source") source = rest[++i] ?? usage("--source needs commons or wikipedia");
	else if (rest[i] === "--lang") lang = rest[++i] ?? usage("--lang needs a language code");
	else if (rest[i].startsWith("--")) usage(`unknown option: ${rest[i]}`);
	else words.push(rest[i]);
}
if (!words.length) usage(kind === "get" ? "missing <ref>" : "missing <query>");
const body = kind === "search"
	? { kind, query: words.join(" "), ...(limit !== undefined && { limit }), ...(source !== undefined && { source }), ...(lang !== undefined && { lang }) }
	: { kind, ref: words.join(" "), ...(width !== undefined && { width }) };

await runRetrievalCli(timeout, (signal) => handleImages(body, { filesRoot, signal }));
