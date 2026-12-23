import { expect, mock, test } from "bun:test";
import { readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { arrangeClipMenu } from "./clip-menu-layout";

mock.module("@/services/renderer/compositor/wasm-compositor", () => ({ wasmCompositor: {} }));
mock.module("@/services/renderer/gpu-renderer", () => ({
	gpuRenderer: {}, initializeGpuRenderer: async () => {}, isGpuAvailable: () => false,
}));
const { MenuSections } = await import("./clip-menu");
const { canHaveTransition } = await import("./transition-menu");
const { canReplaceSubtitles } = await import("@/subtitles/components/replace-subtitles-menu-item");

const separators = (html: string) => html.split('role="separator"').length - 1;

test("a clip menu in parts has one line between the parts that show something, none around empty ones", () => {
	const html = renderToStaticMarkup(
		<MenuSections
			sections={[
				[false, null],
				[<p key="a">a</p>, false],
				[undefined],
				[<p key="b">b</p>, <p key="c">c</p>],
				[<p key="d">d</p>],
				[false],
			]}
		/>,
	);
	expect(html.replace(/<div[^>]*role="separator"[^>]*><\/div>/g, "|")).toBe("<p>a</p>|<p>b</p><p>c</p>|<p>d</p>");
	expect(separators(html)).toBe(2);
	expect(renderToStaticMarkup(<MenuSections sections={[[false], []]} />)).toBe("");
});

test("each part keeps its key when one before it empties, so an open submenu in it stays", () => {
	const keys = (sections: React.ReactNode[][]) =>
		(MenuSections({ sections }) as Array<{ key: string | null }>).map(({ key }) => key);
	expect(keys([[<p key="a">a</p>], [<p key="b">b</p>], [<p key="c">c</p>]])).toEqual(["0", "1", "2"]);
	expect(keys([[<p key="a">a</p>], [false], [<p key="c">c</p>]])).toEqual(["0", "2"]);
});

test("an audio clip's menu has no look part: its items that draw nothing are left out before the lines", () => {
	const audio = { id: "a", type: "audio", locked: false } as never;
	expect(canHaveTransition({ element: audio, track: { id: "t", type: "audio" }, sceneIsCompound: false })).toBe(false);
	expect(canReplaceSubtitles(audio, {})).toBe(false);
	const subtitle = { id: "s", type: "text", caption: { start: 0 } } as never;
	expect(canReplaceSubtitles(subtitle, {})).toBe(true);
	expect(canReplaceSubtitles(subtitle, { locked: true })).toBe(false);
});

const source = readFileSync(new URL("./clip-menu.tsx", import.meta.url), "utf8").replace(/\r\n/g, "\n");
/** The line of an item: when it shows, and what it does. */
const line = (key: string) => source.match(new RegExp(`^\\t\\t"?${key}"?: .*(\\n\\t\\t\\t.*)*`, "m"))?.[0] ?? "";

test("every item of the clip menu has a place in it, once", () => {
	const table = source.slice(source.indexOf("const items: Record<string, ReactNode> = {"), source.indexOf("const has = new Set("));
	const keys = [...table.matchAll(/^\t\t"?([a-z0-9-]+)"?: /gm)].map(([, key]) => key);
	expect(keys.length).toBeGreaterThan(45);
	for (const [many, style] of [[false, undefined], [true, undefined], [false, "capcut"], [true, "capcut"]] as const) {
		const placed = arrangeClipMenu({ has: new Set(keys), off: new Set(), many, locked: false, style }).flat().flatMap((entry) => typeof entry === "string" ? [entry] : entry.parts.flat());
		// Grouping and lining up take several clips.
		const alone = ["group", "line-up", "create-multicam"];
		expect([...placed].sort()).toEqual(keys.filter((key) => many || !alone.includes(key)).sort());
	}
	// Each is drawn with its own key.
	for (const key of keys.filter((each) => each !== "attach" && each !== "detach")) expect(line(key)).toMatch(new RegExp(`key="${key}"|(item|action)\\("${key}"`));
});

test("the clip menu keeps scissors for Split only (Cut shows a clipboard), and cuts without a keyboard", () => {
	expect(source.match(/, ScissorIcon,/g)).toHaveLength(1);
	expect(line("cut")).toContain('"cut-selected", ClipboardIcon');
	expect(line("source-audio")).toContain("isSoundSeparated ? Undo02Icon : AudioWave01Icon");
});

test("what is for one clip is left out for several, and the rest takes all of them", () => {
	for (const key of ["split-shots", "split-layout", "follow-face", "transition", "keyframes", "open-compound", "human-fields", "relink", "replace", "reveal", "denoise", "cutout", "upscale"]) {
		expect(line(key)).toContain("!many && ");
	}
	expect(line("duplicate")).toBe('\t\tduplicate: action("duplicate", "duplicate-selected", Copy01Icon, t("common.duplicate")),');
	expect(line("fine-trim")).toContain("clips.length <= 2 && !isPart && <ClipFineTrimMenu");
	expect(line("agent-check")).toContain("elementIds: clips.map(");
	expect(line("read-aloud")).toContain("clips={clips}");
	// Group only when the selected clips are not already one group.
	expect(source).toContain("const canGroup = many && !(groupIds.size === 1 && [...groupIds][0]);");
	// Line up by sound only for two or more selected recordings (#1816).
	expect(line("line-up")).toContain("many && !!scene && canLineUp(scene.tracks, clips)");
});

test("an item shows only on the clips it can do something with", () => {
	// Mute not on a video without sound, but on a sound from the library, which has no file in Media.
	expect(source).toContain("const hasAudio = mediaSupportsAudio({ media: mediaAsset }) && mediaAsset?.hasAudio !== false;");
	expect(line("mute")).toContain('canElementHaveAudio(element) && (hasAudio || element.type === "audio")');
	// Read aloud only on text, and only when the server can (#1716).
	expect(line("read-aloud")).toContain("isText && canReadAloud && ");
	// Upscale on a video or a picture, not on a 3D model or a Lottie kept as an image (#1714).
	expect(source).toContain('const isPicture = element.type === "image" && !!mediaAsset?.file && !isDrawnFile(mediaAsset.file);');
	expect(line("upscale")).toContain("(isVideo || isPicture) && !!tools.upscale");
	// Open in Blender too, and only where Blender can be started; a skeleton only for a 3D model.
	expect(source).toContain('const isModel = element.type === "image" && !!mediaAsset?.file && isModelFile(mediaAsset.file);');
	expect(line("blender")).toContain("isModel && mediaId !== null && canOpenBlender");
	expect(line("rig")).toContain("isModel && !!tools.rig");
	// Words per caption next to Re-place subtitles, on the same captions (#1453).
	expect(source).toContain("const isCaption = canReplaceSubtitles(element, track);");
	expect(line("subtitles")).toContain("isCaption && ");
	expect(line("words-per-caption")).toContain("isCaption && ");
	// Relink only on a clip whose file is missing, for every clip using that file; Replace stays this clip's (#1432).
	expect(line("relink")).toContain("hasMediaId(element) && offline && ");
	expect(line("relink")).toContain("const kind = relinkKind({ scenes: editor.scenes.getScenes(), id: element.mediaId, kind: element.type });");
	// It skips clips the file cannot serve (a separated sound, for a video without sound).
	expect(line("relink")).toContain("pickReplacementMedia({ editor, fromId: element.mediaId, kind, skipMismatched: true });");
	expect(line("replace")).toContain("pickReplacementMedia({ editor, fromId: element.mediaId, kind: element.type, clips: [element.id] })");
});

test("a lock turns items off instead of hiding them; what only reads the clip stays on", () => {
	const off = source.slice(source.indexOf("const LOCKED_OFF = ["), source.indexOf("const stop ="));
	for (const key of ["split", "cut", "delete", "mute", "visibility", "source-audio", "compound", "break-apart", "pauses", "split-layout", "follow-face", "remove-area", "reverse", "stabilize", "relink", "replace", "group", "ungroup", "create-multicam", "make-normal"]) expect(off).toContain(`"${key}"`);
	for (const key of ["copy", "duplicate", "open-compound", "keyframes", "reveal", "blender", "agent-check", "lock"]) expect(off).not.toContain(`"${key}"`);
	// Off only when all of the selection is locked: else the others still change, with a notice.
	expect(source).toContain("lockedRefs(scene.tracks, clips).length === clips.length");
});
