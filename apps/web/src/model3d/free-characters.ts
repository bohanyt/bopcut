// Blocky 3D characters anybody may use, drawn by code from a few words (see draw-skin.ts), so none is a file to ship
// and none is taken from a game. The Stickers tab offers them; an agent gets the same ones from `look`.
import type { StaticMessageKey } from "@/i18n/translate";
import type { CharacterLook } from "./draw-skin";

type FreeCharacter = { nameKey: StaticMessageKey; look: CharacterLook; /** What else somebody may look for. */ words: string };
const EVERY = "3d character person people minecraft blocky karakter orang tokoh boneka kotak";

export const FREE_CHARACTERS = {
	plain: { nameKey: "characters.plain", look: { plain: "#d9dbe0" }, words: "plain blank mannequin dummy no skin polos kosong tanpa skin manekin" },
	casual: { nameKey: "characters.casual", look: { shirt: "blue", trousers: "navy" }, words: "casual shirt santai kaus" },
	cap: { nameKey: "characters.cap", look: { hairStyle: "cap", headwear: "red", shirt: "white", pattern: "stripes", patternColor: "red", skin: "tan" }, words: "cap hat kid topi anak" },
	"long-hair": { nameKey: "characters.longHair", look: { hairStyle: "long", hair: "#5a3322", shirt: "yellow", trousers: "#5b6b8c" }, words: "long hair girl woman rambut panjang cewek perempuan" },
	hijab: { nameKey: "characters.hijab", look: { hairStyle: "hijab", headwear: "#7fb8ad", shirt: "#f2e8da", sleeves: "long", trousers: "#7a6a58", skin: "tan" }, words: "hijab woman kerudung jilbab perempuan" },
	suit: { nameKey: "characters.suit", look: { hair: "black", shirt: "#2b2f3a", sleeves: "long", tie: "red", trousers: "#2b2f3a", glasses: true, skin: "light" }, words: "suit tie office boss jas dasi kantor bos" },
} as const satisfies Record<string, FreeCharacter>;
export type FreeCharacterName = keyof typeof FREE_CHARACTERS;

export const isFreeCharacter = (name: string): name is FreeCharacterName => Object.hasOwn(FREE_CHARACTERS, name);
/** Where the editor's server has one: its model, or a small picture of it from the front. */
export const freeCharacterUrl = (name: FreeCharacterName, kind: "glb" | "png") => `/api/model3d/characters/${name}.${kind}`;
export const freeCharacterWords = (name: FreeCharacterName) => `${FREE_CHARACTERS[name].words} ${EVERY}`;
