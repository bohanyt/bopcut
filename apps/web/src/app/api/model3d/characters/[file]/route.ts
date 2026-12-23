// The free characters (see model3d/free-characters.ts), the blocky ones built when asked for: `plain.glb` is the model, `plain.png` a picture.
import { buildBlockyCharacter } from "@/model3d/blocky-character";
import { drawSkin } from "@/model3d/draw-skin";
import { FREE_CHARACTERS, isFreeCharacter } from "@/model3d/free-characters";
import { freeCharacterFile } from "@/model3d/free-character-file";
import { frontOfSkin } from "@/model3d/skin-front";

export const runtime = "nodejs";

export async function GET(_request: Request, { params }: { params: Promise<{ file: string }> }) {
	const [, name, kind] = /^([a-z-]+)\.(glb|png)$/.exec((await params).file) ?? [];
	if (!name || !isFreeCharacter(name)) return new Response("Not found", { status: 404, headers: { "Content-Type": "text/plain; charset=utf-8" } });
	const character = FREE_CHARACTERS[name], skin = "look" in character ? drawSkin(character.look) : null;
	const bytes = !skin ? await freeCharacterFile(name, kind as "glb" | "png") : kind === "glb" ? buildBlockyCharacter(skin) : frontOfSkin(skin);
	return new Response(new Uint8Array(bytes), { headers: { "Content-Type": kind === "glb" ? "model/gltf-binary" : "image/png", "Cache-Control": "no-cache", "Cross-Origin-Resource-Policy": "same-origin" } });
}
