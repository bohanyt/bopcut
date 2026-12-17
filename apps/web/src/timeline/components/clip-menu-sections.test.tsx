import { expect, mock, test } from "bun:test";
import { readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";

mock.module("@/services/renderer/compositor/wasm-compositor", () => ({ wasmCompositor: {} }));
mock.module("@/services/renderer/gpu-renderer", () => ({
	gpuRenderer: {}, initializeGpuRenderer: async () => {}, isGpuAvailable: () => false,
}));
const { MenuSections } = await import("./timeline-element");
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

test("the clip menu keeps scissors for Split only (Cut shows a clipboard) and offers Group and Ungroup by the clip", () => {
	const source = readFileSync(new URL("./timeline-element.tsx", import.meta.url), "utf8");
	const menu = source.slice(source.indexOf("function TimelineElementMenu("), source.indexOf("export function MenuSections("));
	expect(menu.match(/icon=\{ScissorIcon\}/g)).toHaveLength(1);
	expect(menu).toContain("isElementSourceAudioSeparated ? Undo02Icon : AudioWave01Icon");
	// Cut is there for a mouse or a phone, not only as Ctrl+X.
	expect(menu).toContain('action="cut-selected"');
	expect(menu).toContain('t("timeline.group")');
	expect(menu).toContain('t("timeline.ungroup")');
	// Every item the menu had stays, and the two render-null ones are gated where they are placed.
	const items = [...menu.matchAll(/key="([a-z-]+)"/g)].map(([, key]) => key);
	expect(items).toEqual([
		"split", "split-shots", "slow-down", "fine-trim", "cut", "copy", "duplicate",
		"group", "ungroup", "compound", "line-up", "create-multicam", "save-template", "angle", "open-compound", "make-normal", "break-apart",
		"mute", "source-audio", "read-aloud", "pauses", "normalize", "denoise", "clean-voice", "duck-music", "separate",
		"transition", "visibility", "split-layout", "follow-face", "cutout", "upscale", "make-model", "rig", "subtitles", "words-per-caption", "keyframes",
		"reveal", "relink", "replace", "blender", "lock", "human-fields", "agent-check",
		"delete",
	]);
	expect(menu).toContain('transitionable && <TransitionMenu key="transition"');
	// Line up by sound only for two or more selected recordings, this clip among them (#1816).
	expect(menu).toContain('isCurrentElementSelected && !!scene && canLineUp(scene.tracks, selectedElements) && (');
	// Pieces of a multicam clip have their angle, and Make normal clips in place of Break apart.
	expect(menu).toContain('isCompoundElement(element) && isPiece && !!content && (');
	// Read aloud only on text, for the selected texts when this one is among them (#1716).
	// Placed only when the server can read aloud: it is a text's only sound item, so its part would be empty.
	expect(menu).toContain('element.type === "text" && canReadAloud && (');
	expect(menu).toContain('<ReadAloudMenuItem key="read-aloud" clips={isCurrentElementSelected ? selectedElements : [thisClip]} disabled={locked} />');
	// Upscale on a video or a picture, not on a 3D model or a Lottie kept as an image (#1714).
	expect(source).toContain('const isPicture = element.type === "image" && !!mediaAsset?.file && !isDrawnFile(mediaAsset.file);');
	expect(menu).toContain('selectedElements.length <= 1 && (element.type === "video" || isPicture) && (');
	// Open in Blender too, and only where Blender can be started.
	expect(menu.slice(menu.indexOf('key="replace"'), menu.indexOf('key="blender"'))).toContain("selectedElements.length <= 1 && isModel && mediaId !== null && canOpenBlender && (");
	// A skeleton only for a 3D model, not for a picture or a Lottie.
	expect(source).toContain('const isModel = element.type === "image" && !!mediaAsset?.file && isModelFile(mediaAsset.file);');
	expect(menu.slice(menu.indexOf('key="make-model"'), menu.indexOf('key="rig"'))).toContain("selectedElements.length <= 1 && isModel && (");
	expect(menu).toContain('canReplaceSubtitles(element, track) && <ReplaceSubtitlesMenuItem key="subtitles"');
	// Words per caption, next to Re-place subtitles, on the same captions (#1453).
	expect(menu).toContain('canReplaceSubtitles(element, track) && <RechunkCaptionsMenu key="words-per-caption" element={element} track={track} selected={selectedElements} />');
	// Relink only on a clip whose file is missing, for every clip using that file (no clip list); Replace stays this clip's (#1432).
	expect(menu).toContain("selectedElements.length === 1 && hasMediaId(element) && offline && (");
	// It skips clips the file cannot serve (a separated sound, for a video without sound) and asks for a video when a video clip uses the file.
	expect(menu).toContain("pickReplacementMedia({ editor, fromId: element.mediaId, kind, skipMismatched: true });");
	expect(menu).toContain("const kind = relinkKind({ scenes: editor.scenes.getScenes(), id: element.mediaId, kind: element.type });");
	expect(menu.slice(menu.indexOf('key="relink"'), menu.indexOf('key="replace"'))).toContain("disabled={locked}");
	expect(menu).toContain("pickReplacementMedia({ editor, fromId: element.mediaId, kind: element.type, clips: [element.id] });");
	// Group only when the selected clips are not already one group.
	expect(menu).toContain("canGroup && (");
	// Attach to… and Detach between Ungroup and Create compound, for the selected clips when this one is among them.
	const attach = menu.indexOf("...attachMenuItems({ clips: isCurrentElementSelected ? selectedElements : [thisClip],");
	expect(menu.indexOf('key="ungroup"')).toBeLessThan(attach);
	expect(attach).toBeLessThan(menu.indexOf('key="compound"'));
	// Edit first, Delete last, each in its own part.
	expect(menu.indexOf('key="split"')).toBeLessThan(menu.indexOf('key="group"'));
	expect(menu.indexOf('key="group"')).toBeLessThan(menu.indexOf('key="mute"'));
	expect(menu.indexOf('key="mute"')).toBeLessThan(menu.indexOf('key="transition"'));
	expect(menu.indexOf('key="transition"')).toBeLessThan(menu.indexOf('key="lock"'));
	expect(menu.indexOf('key="lock"')).toBeLessThan(menu.indexOf('key="delete"'));
});
