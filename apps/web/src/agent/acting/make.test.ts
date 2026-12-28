import { expect, test } from "bun:test";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { buildBlockyCharacter } from "@/model3d/blocky-character";
import { drawSkin } from "@/model3d/draw-skin";
import { storyId } from "../story/make";
import type { TimelineElement } from "@/timeline";
import { TICKS_PER_SECOND } from "@/wasm";
import { pausesOf, drawnInstead, freeVoiceStart, hitSounds, nameId } from "./make";

test("a character in the files is told about when one was drawn in its place (L050)", async () => {
	const root = await fs.mkdtemp(path.join(os.tmpdir(), "drawn-")), look = { shirt: "red" } as const, character = buildBlockyCharacter(drawSkin({}));
	try {
		await fs.mkdir(path.join(root, "animation"));
		await fs.mkdir(path.join(root, "people"));
		for (const file of ["people/uncle-joe.glb", "animation/ann-0123456789.glb"]) await fs.writeFile(path.join(root, file), character);
		await fs.writeFile(path.join(root, "ben.glb"), "no model");
		const told = (...characters: { name: string; look?: typeof look; skin?: string }[]) => drawnInstead(characters, { filesRoot: root, workspace: root });
		expect(await told({ name: "Joe", look })).toEqual(['Joe is a drawn, blocky character without fingers, and the files have people/uncle-joe.glb. Send {"name":"Joe","skin":"people/uncle-joe.glb"} in characters']);
		// Its own file, another name, a model that cannot act, and what an earlier version drew.
		expect(await told({ name: "Joe", skin: "people/uncle-joe.glb" }, { name: "AuntJoe" }, { name: "Ben" }, { name: "Ann" })).toEqual([]);
	} finally {
		await fs.rm(root, { recursive: true, force: true });
	}
});

test("the sound of a hit is as long as its file is, read once; one that is not there is told with the action that asks for it", async () => {
	const root = await fs.mkdtemp(path.join(os.tmpdir(), "hit-"));
	try {
		await fs.writeFile(path.join(root, "thud.wav"), "sound");
		await fs.writeFile(path.join(root, "still.png"), "picture");
		const asked: string[] = [];
		const runner = async (_tool: string, args: string[]) => {
			asked.push(path.basename(args.at(-1)!));
			return { stdout: JSON.stringify(asked.at(-1) === "thud.wav" ? { streams: [{ codec_type: "audio" }], format: { duration: "0.42" } } : { streams: [], format: {} }), stderr: "" };
		};
		const actions = ["thud.wav", undefined, "gone.wav", "thud.wav", "still.png"].map((sound, i) => ({ sound, label: `scenes[0].actions[${i}]` }));
		const heard = await hitSounds({ scenes: [{ actions }] } as never, { filesRoot: root, workspace: root, signal: new AbortController().signal, runner } as never);
		expect([...heard.seconds]).toEqual([["thud.wav", 0.42], ["gone.wav", 0], ["still.png", 0]]);
		expect(asked).toEqual(["thud.wav", "still.png"]);
		expect(heard.problems).toEqual([
			"scenes[0].actions[2].sound: No file at gone.wav under AGENT_FILES_ROOT. Give a sound file of the agent files folder (find_media type audio), or leave sound out",
			"scenes[0].actions[4].sound: it has no sound. Give a sound file of the agent files folder (find_media type audio), or leave sound out",
		]);
	} finally {
		await fs.rm(root, { recursive: true, force: true });
	}
});

test("two names never share an id, so making one does not take the other away (L072)", () => {
	expect(nameId("The  Cafe!")).toBe("the-cafe");
	expect(nameId("Café")).toBe("cafe");
	const long = "A very long name of an animation for the shop", names = ["日本語", "Привет", "日本語 2", "Привет 2", "!!!", "Cat 🐈", "Cat", "Bø", "B", `${long} part 1`, `${long} part 2`];
	for (const id of [nameId, storyId]) {
		const ids = names.map((name) => id(name));
		expect(new Set(ids).size).toBe(names.length);
		for (const each of ids) expect(each).toMatch(/^[a-z0-9][a-z0-9-]{0,39}$/);
		// The same name, written the same but for its case and the spaces around it, is made again.
		expect(names.map((name) => id(` ${name.toUpperCase()} `))).toEqual(ids);
	}
});

test("a new recording for an animation that has a voice already goes behind it until its words are heard (L075)", () => {
	const clip = (agentId: string, from: number, length: number) => ({ agentId, startTime: from * TICKS_PER_SECOND, duration: length * TICKS_PER_SECOND }) as Pick<TimelineElement, "agentId" | "startTime" | "duration">;
	const at = (elements: ReturnType<typeof clip>[], start = 0, name = "Voice") => freeVoiceStart({ tracks: [{ name, elements }], but: "cup-voice", start, length: 4 });
	// The pieces of the version before, with the pauses cut out of it.
	expect(at([clip("cup-voice-1", 0, 2), clip("cup-voice-2", 2, 3.5)])).toBe(6);
	// Nothing in its way: its own clip from a try before, another track, or clips that end before it or start after it.
	expect([at([]), at([clip("cup-voice", 0, 9)]), at([clip("other", 0, 9)], 0, "Music"), at([clip("a", 0, 2), clip("b", 6, 1)], 2)]).toEqual([0, 0, 0, 2]);
});

test("a recording that is measured as quiet all through is kept whole, not cut to nothing", () => {
	expect(pausesOf([[1, 2], [4, 5], [9, 11]], 3, 5)).toEqual([[1, 2]]);
	expect([pausesOf([[0, 8]], 3, 5), pausesOf([[2.95, 7.95]], 3, 5), pausesOf(null, 3, 5)]).toEqual([null, null, null]);
	expect(pausesOf([], 3, 5)).toEqual([]);
});
