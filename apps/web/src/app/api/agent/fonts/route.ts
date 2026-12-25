import { promises as fs } from "node:fs";
import path from "node:path";
import { isForeignOrigin, refusedResponse } from "@/agent/origin";
import { readBytesLimited } from "@/agent/request-body";
import { fontFileFormat, fontFileName } from "@/fonts/font-file";
import type { CustomFont } from "@/fonts/custom-font-types";
import { describeFontBytes, listWorkspaceFonts, workspaceFontDirectory } from "@/fonts/workspace-fonts";

/** The largest font file taken (a full CJK font is about 20 MB). */
const MAX_FONT_BYTES = 40 * 1024 * 1024;

// Left out of the proxy with the other agent routes (proxy.ts): each handler makes its check first.
export async function GET(request: Request) {
	const refused = refusedResponse(request);
	if (refused) return refused;
	return Response.json(await listWorkspaceFonts(), { headers: { "Cache-Control": "no-store" } });
}

const sameFont = (a: Pick<CustomFont, "family" | "weight" | "style">, b: Pick<CustomFont, "family" | "weight" | "style">) =>
	a.family === b.family && a.weight === b.weight && a.style === b.style;

/** The name a font is saved under: `name`, or with a number when that file is another font ("Regular.ttf" of two families). */
async function freeFontName(name: string, bytes: Uint8Array): Promise<string> {
	const font = await describeFontBytes(name, bytes);
	if (!font) return name;
	const files = new Map((await listWorkspaceFonts()).map((entry) => [entry.file.toLowerCase(), entry]));
	const extension = path.extname(name), stem = path.basename(name, extension);
	for (let n = 1; ; n++) {
		const free = n === 1 ? name : `${stem} (${n})${extension}`;
		const there = files.get(free.toLowerCase());
		if (!there || sameFont(there, font)) return there?.file ?? free;
	}
}

/** Adds a font file (form field `file`) to the workspace's fonts; the same font under the same name is replaced. */
export async function POST(request: Request) {
	const refused = refusedResponse(request);
	if (refused) return refused;
	if (isForeignOrigin(request))
		return Response.json({ error: "Requests must come from the editor itself" }, { status: 403 });
	const length = Number(request.headers.get("content-length") ?? 0);
	if (length > MAX_FONT_BYTES + 64 * 1024)
		return Response.json({ error: "Font file too large" }, { status: 413 });
	// Read with a limit first (a body without a length could be any size), then parsed as the form.
	const body = await readBytesLimited({ req: request, max: MAX_FONT_BYTES + 64 * 1024 }).catch(() => new Uint8Array(0));
	if (body === null) return Response.json({ error: "Font file too large" }, { status: 413 });
	let file: FormDataEntryValue | null;
	try {
		file = (await new Response(body, { headers: { "Content-Type": request.headers.get("content-type") ?? "" } }).formData()).get("file");
	} catch {
		return Response.json({ error: "Send the font as form data, in a field named file" }, { status: 400 });
	}
	if (!(file instanceof Blob)) return Response.json({ error: "No font file sent" }, { status: 400 });
	if (file.size > MAX_FONT_BYTES) return Response.json({ error: "Font file too large" }, { status: 413 });
	const bytes = new Uint8Array(await file.arrayBuffer());
	const format = fontFileFormat(bytes);
	if (!format)
		return Response.json({ error: "Not a font file this editor reads (TTF, OTF, WOFF or WOFF2)" }, { status: 415 });
	const name = await freeFontName(fontFileName("name" in file && typeof file.name === "string" ? file.name : "font", format), bytes);
	const directory = workspaceFontDirectory();
	await fs.mkdir(directory, { recursive: true });
	const target = path.join(directory, name);
	const temporary = `${target}.${crypto.randomUUID()}.tmp`;
	try {
		await fs.writeFile(temporary, bytes);
		await fs.rename(temporary, target);
	} catch (error) {
		await fs.rm(temporary, { force: true }).catch(() => {});
		return Response.json({ error: error instanceof Error ? error.message : "Could not save the font" }, { status: 500 });
	}
	const font = (await listWorkspaceFonts()).find((entry) => entry.file === name);
	return font
		? Response.json(font)
		: Response.json({ error: "The file was saved but could not be read as a font" }, { status: 422 });
}
