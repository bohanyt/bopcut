import { promises as fs } from "node:fs";
import path from "node:path";
import { refusedResponse } from "@/agent/origin";
import { FONT_CONTENT_TYPES, fontFileFormatOfName } from "@/fonts/font-file";
import { workspaceFontDirectory } from "@/fonts/workspace-fonts";

/** One of the workspace's font files. Its URL carries the file's version, so it is cached for good. */
export async function GET(request: Request, { params }: { params: Promise<{ file: string }> }) {
	// Left out of the proxy with the other agent routes (proxy.ts): the proxy's check comes first here.
	const refused = refusedResponse(request);
	if (refused) return refused;
	const { file } = await params;
	const format = fontFileFormatOfName(file);
	if (!format || file !== path.basename(file) || file.startsWith("."))
		return new Response("Not found", { status: 404 });
	try {
		const bytes = await fs.readFile(path.join(workspaceFontDirectory(), file));
		return new Response(bytes, {
			headers: {
				"Content-Type": FONT_CONTENT_TYPES[format],
				"Cache-Control": "private, max-age=31536000, immutable",
			},
		});
	} catch {
		return new Response("Not found", { status: 404 });
	}
}
