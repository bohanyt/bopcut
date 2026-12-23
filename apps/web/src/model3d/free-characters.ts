// 3D characters anybody may use, none taken from a game. The blocky ones are drawn by code from a few words (see
// draw-skin.ts), so they are no files to ship, and an agent gets the same ones from `look`. The others are models in
// public/characters with the same joints, and an agent names them as a `skin`. The Stickers tab offers all of them.
import type { StaticMessageKey } from "@/i18n/translate";
import type { CharacterLook } from "./draw-skin";

type FreeCharacter = { nameKey: StaticMessageKey; /** Without one it is a file. */ look?: CharacterLook; /** What else somebody may look for. */ words: string };
const EVERY = "3d character person people karakter orang tokoh boneka", BLOCKY = "minecraft blocky kotak";

export const FREE_CHARACTERS = {
	streamer: { nameKey: "characters.streamer", words: "streamer vtuber anime chibi cute hoodie blond gamer lucu imut pirang" },
	plain: { nameKey: "characters.plain", look: { plain: "#d9dbe0" }, words: "plain blank mannequin dummy no skin polos kosong tanpa skin manekin" },
	casual: { nameKey: "characters.casual", look: { shirt: "blue", trousers: "navy" }, words: "casual shirt santai kaus" },
	cap: { nameKey: "characters.cap", look: { hairStyle: "cap", headwear: "red", shirt: "white", pattern: "stripes", patternColor: "red", skin: "tan" }, words: "cap hat kid topi anak" },
	"long-hair": { nameKey: "characters.longHair", look: { hairStyle: "long", hair: "#5a3322", shirt: "yellow", trousers: "#5b6b8c" }, words: "long hair girl woman rambut panjang cewek perempuan" },
	hijab: { nameKey: "characters.hijab", look: { hairStyle: "hijab", headwear: "#7fb8ad", shirt: "#f2e8da", sleeves: "long", trousers: "#7a6a58", skin: "tan" }, words: "hijab woman kerudung jilbab perempuan" },
	suit: { nameKey: "characters.suit", look: { hair: "black", shirt: "#2b2f3a", sleeves: "long", tie: "red", trousers: "#2b2f3a", skin: "light" }, words: "suit tie office boss jas dasi kantor bos" },
} as const satisfies Record<string, FreeCharacter>;
export type FreeCharacterName = keyof typeof FREE_CHARACTERS;

export const isFreeCharacter = (name: string): name is FreeCharacterName => Object.hasOwn(FREE_CHARACTERS, name);
/** Where the editor's server has one: its model, or a small picture of it from the front. */
export const freeCharacterUrl = (name: FreeCharacterName, kind: "glb" | "png") => `/api/model3d/characters/${name}.${kind}`;
export const freeCharacterWords = (name: FreeCharacterName) => `${FREE_CHARACTERS[name].words} ${EVERY}${"look" in FREE_CHARACTERS[name] ? ` ${BLOCKY}` : ""}`;
