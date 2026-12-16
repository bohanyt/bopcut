// three's decoders for compressed glTF models, from the editor itself (see model3d/decoders-server.ts).
import { modelDecoder } from "@/model3d/decoders-server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request, { params }: { params: Promise<{ file: string }> }) {
	const text = { "Content-Type": "text/plain; charset=utf-8" };
	let decoder: Awaited<ReturnType<typeof modelDecoder>>;
	try {
		decoder = await modelDecoder((await params).file);
	} catch {
		// Installed but not readable now: worth asking again, unlike a missing file.
		return new Response("The decoder could not be read", { status: 500, headers: text });
	}
	if (!decoder) return new Response("Not found. If this is a decoder, run bun install.", { status: 404, headers: text });
	const headers = { "Content-Type": decoder.type, "Cache-Control": "no-cache", ETag: decoder.tag, "Cross-Origin-Resource-Policy": "same-origin" };
	if (request.headers.get("if-none-match") === decoder.tag) return new Response(null, { status: 304, headers });
	return new Response(new Uint8Array(decoder.bytes), { headers });
}
