// The Lottie player's WebAssembly, from the editor itself (see lottie/player-wasm-server.ts).
import { playerWasm } from "@/lottie/player-wasm-server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
	const wasm = await playerWasm().catch(() => null);
	if (!wasm) return new Response("The Lottie player is not installed. Run bun install.", { status: 404, headers: { "Content-Type": "text/plain; charset=utf-8" } });
	const headers = { "Content-Type": "application/wasm", "Cache-Control": "no-cache", ETag: wasm.tag, "Cross-Origin-Resource-Policy": "same-origin" };
	if (request.headers.get("if-none-match") === wasm.tag) return new Response(null, { status: 304, headers });
	return new Response(new Uint8Array(wasm.bytes), { headers });
}
