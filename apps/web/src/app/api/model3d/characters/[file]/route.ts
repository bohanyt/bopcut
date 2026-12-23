// The free blocky characters, built when asked for (see model3d/free-characters.ts): `plain.glb` is the model, `plain.png` a picture.
import { buildBlockyCharacter } from "@/model3d/blocky-character";
import { drawSkin } from "@/model3d/draw-skin";
import { FREE_CHARACTERS, isFreeCharacter } from "@/model3d/free-characters";
import { frontOfSkin } from "@/model3d/skin-front";

export const runtime = "nodejs";

export async function GET(_request: Request, { params }: { params: Promise<{ file: string }> }) {
	const [, name, kind] = /^([a-z-]+)\.(glb|png)$/.exec((await params).file) ?? [];
	if (!name || !isFreeCharacter(name)) return new Response("Not found", { status: 404, headers: { "Content-Type": "text/plain; charset=utf-8" } });
	const skin = drawSkin(FREE_CHARACTERS[name].look), bytes = kind === "glb" ? buildBlockyCharacter(skin) : frontOfSkin(skin);
	return new Response(new Uint8Array(bytes), { headers: { "Content-Type": kind === "glb" ? "model/gltf-binary" : "image/png", "Cache-Control": "no-cache", "Cross-Origin-Resource-Policy": "same-origin" } });
}
