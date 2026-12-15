// three's decoders for compressed glTF models, from the editor itself (see model3d/decoders-server.ts).
import { modelDecoder } from "@/model3d/decoders-server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request, { params }: { params: Promise<{ file: string }> }) {
	const decoder = await modelDecoder((await params).file).catch(() => null);
	if (!decoder) return new Response("Not found", { status: 404, headers: { "Content-Type": "text/plain; charset=utf-8" } });
	const headers = { "Content-Type": decoder.type, "Cache-Control": "no-cache", ETag: decoder.tag, "Cross-Origin-Resource-Policy": "same-origin" };
	if (request.headers.get("if-none-match") === decoder.tag) return new Response(null, { status: 304, headers });
	return new Response(new Uint8Array(decoder.bytes), { headers });
}
