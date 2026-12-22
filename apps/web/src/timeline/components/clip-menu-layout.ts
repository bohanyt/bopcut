// Where each item of a clip's menu goes (pure): the most-used ones are one press away, the rest is in the
// groups Edit, Picture, Sound, AI and File.

/** Whatever the clip, the same items are in the same group and order. Parts of a group have a line between them. */
const GROUPS = {
	edit: [["split-shots", "slow-down", "reverse", "fine-trim", "cut-on-beats", "subtitles", "words-per-caption", "ungroup", "compound", "put-in-3d-scene", "break-apart", "make-normal"]],
	picture: [["split-layout", "follow-face", "remove-area", "stabilize", "keyframes"]],
	sound: [["pauses", "clean-voice", "duck-music", "source-audio", "normalize", "denoise", "show-beats"], ["new-voice"]],
	ai: [["cutout", "upscale", "make-model", "rig", "separate", "read-aloud"], ["agent-check", "human-fields"]],
	file: [["reveal", "replace", "full-quality", "blender", "save-template"]],
} as const;

/** Items that are a few choices under a name: a group holding one of them is a group. */
const CHOICES: ReadonlySet<string> = new Set(["fine-trim", "cut-on-beats", "words-per-caption", "normalize", "denoise", "upscale", "stabilize"]);

export type ClipMenuGroup = keyof typeof GROUPS;
/** An item by its key, or a group with the items in it. */
export type ClipMenuEntry = string | { group: ClipMenuGroup; parts: string[][]; off: boolean };

/**
 * The menu's parts, from the top down, with the items in `has`; one with none stays, empty. `off` are those that show but cannot be used
 * now. `many`: several clips are selected. `locked`: the clip itself is, so unlocking it comes first.
 */
export function arrangeClipMenu({ has, off, many, locked }: { has: ReadonlySet<string>; off: ReadonlySet<string>; many: boolean; locked: boolean }): ClipMenuEntry[][] {
	const together = ["group", "ungroup", "compound", "line-up", "create-multicam"];
	const group = (name: ClipMenuGroup): ClipMenuEntry[] => {
		const parts = GROUPS[name].map((part) => part.filter((key) => has.has(key) && !(many && together.includes(key))));
		const keys = parts.flat();
		// One item needs no group. AI stays one: its items come and go with the server's tools.
		if (name !== "ai" && keys.length === 1 && !CHOICES.has(keys[0])) return keys;
		return keys.length > 0 ? [{ group: name, parts, off: keys.every((key) => off.has(key)) }] : [];
	};
	const items = (...keys: string[]) => keys.filter((key) => has.has(key));
	return [
		items("track-locked", ...(locked ? ["lock"] : []), "relink", "open-compound", "angle"),
		items("split", "cut", "copy", "paste-attributes", "duplicate"),
		many ? items(...together) : [],
		items("mute", "visibility", ...(locked ? [] : ["lock"])),
		[...items("transition", "attach", "detach"), ...group("edit"), ...group("picture"), ...group("sound"), ...group("ai"), ...group("file")],
		items("delete"),
	];
}
