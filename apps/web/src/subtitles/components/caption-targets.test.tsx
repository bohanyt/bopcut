import { afterEach, beforeEach, expect, spyOn, test } from "bun:test";
import { Window } from "happy-dom";
import { act } from "react";
import type { Root } from "react-dom/client";
import type { EditorCore as Editor } from "@/core";
import { audio, fixture, getHost, scene, t, text, video } from "@/timeline/__tests__/compound-fixtures";
import { activeWordIndex } from "@/text/caption";
import type { TranscriptionResult } from "@/transcription/types";

let dom: Window;
let root: Root;
let editor: Editor;
let resetEditor: () => void;
let restoreGlobals: () => void;

beforeEach(async () => {
	dom = new Window();
	const globals = {
		window: dom, document: dom.document, navigator: dom.navigator, Node: dom.Node, Element: dom.Element,
		CustomEvent: dom.CustomEvent, DocumentFragment: dom.DocumentFragment,
		MutationObserver: dom.MutationObserver, HTMLElement: dom.HTMLElement,
		getComputedStyle: dom.getComputedStyle.bind(dom), IS_REACT_ACT_ENVIRONMENT: true,
		requestAnimationFrame: dom.requestAnimationFrame.bind(dom), cancelAnimationFrame: dom.cancelAnimationFrame.bind(dom),
	};
	const originals = Object.entries(globals).map(([key, value]) => {
		const descriptor = Object.getOwnPropertyDescriptor(globalThis, key);
		Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
		return [key, descriptor] as const;
	});
	restoreGlobals = () => {
		for (const [key, descriptor] of originals) {
			if (descriptor) Object.defineProperty(globalThis, key, descriptor);
			else Reflect.deleteProperty(globalThis, key);
		}
	};
	const { createRoot } = await import("react-dom/client");
	const { EditorCore } = await import("@/core");
	root = createRoot(document.body.appendChild(document.createElement("div")));
	EditorCore.reset();
	editor = EditorCore.createRenderOnly();
	resetEditor = () => EditorCore.reset();
	editor.audio.dispose();
	const scenes = fixture();
	const host = getHost(scenes);
	host.tracks.main.elements = [video("video", 0, 4)];
	host.tracks.overlay = [{
		id: "captions", type: "text", name: "Titles", hidden: false,
		elements: [{ ...text("hello world", 0, 2), trimStart: t(1) }],
	}];
	scenes.push(scene("next", { ...host.tracks, overlay: [], audio: [], main: { ...host.tracks.main, elements: [] } }));
	const date = new Date(0);
	editor.project.setActiveProject({ project: {
		metadata: { id: "p", name: "Project", duration: t(4), createdAt: date, updatedAt: date },
		settings: { fps: { numerator: 30, denominator: 1 }, canvasSize: { width: 1000, height: 1000 }, background: { type: "color", color: "#000000" } },
		currentSceneId: "main", scenes, version: 1,
	} });
	editor.scenes.setScenes({ scenes, activeSceneId: "main" });
});

afterEach(async () => {
	try {
		await act(async () => root.unmount());
		resetEditor();
		await dom.close();
	} finally {
		restoreGlobals();
	}
});

const tracks = () => editor.scenes.getActiveScene().tracks;
async function click(button: Element) {
	await act(async () => button.dispatchEvent(new dom.MouseEvent("click", { bubbles: true }) as unknown as Event));
}

test("Make captions refuses a result after switching scenes", async () => {
	const [media, audio, transcription, { Captions }] = await Promise.all([
		import("@/media/mediabunny"), import("@/media/audio"),
		import("@/services/transcription/service"), import("@/subtitles/components/assets-view"),
	]);
	const pending = Promise.withResolvers<TranscriptionResult>();
	const extract = spyOn(media, "extractTimelineAudio").mockResolvedValue(new Blob());
	const decode = spyOn(audio, "decodeAudioToFloat32").mockResolvedValue({ samples: new Float32Array(16), sampleRate: 16000 });
	const transcribe = spyOn(transcription.transcriptionService, "transcribe").mockReturnValue(pending.promise);
	const shown: (string | null)[] = [];
	const scroll = spyOn(dom.HTMLElement.prototype, "scrollIntoView").mockImplementation(function (this: { textContent: string | null }) { shown.push(this.textContent); });
	try {
		await act(async () => root.render(<Captions />));
		const generate = [...document.querySelectorAll("button")].find((button) => button.textContent === "Make captions")!;
		await click(generate);
		expect(transcribe).toHaveBeenCalledTimes(1);
		await act(async () => editor.scenes.switchToScene({ sceneId: "next" }));
		await act(async () => pending.resolve({
			text: "From the first scene", language: "en",
			segments: [{ start: 0, end: 1, text: "From the first scene" }],
		}));
		expect(tracks().overlay).toEqual([]);
		expect(editor.command.canUndo()).toBe(false);
		expect(document.body.textContent).toContain("You opened another scene or project.");
		// The message stands below the button, past the end of a short panel: it is scrolled to, once.
		expect(shown).toEqual([document.querySelector('[role="alert"]')!.textContent]);
		// The panel shown again is clean from its first moment.
		await act(async () => root.render(null));
		await act(async () => root.render(<Captions />));
		expect(shown).toHaveLength(1);
		expect(document.querySelector('[role="alert"]')).toBeNull();
	} finally {
		scroll.mockRestore();
		extract.mockRestore();
		decode.mockRestore();
		transcribe.mockRestore();
	}
});

test("Generate shows the share heard, also after a tab switch, and Cancel stops it without an error (#1647)", async () => {
	const [media, audio, transcription, { Captions }] = await Promise.all([
		import("@/media/mediabunny"), import("@/media/audio"),
		import("@/services/transcription/service"), import("@/subtitles/components/assets-view"),
	]);
	const signals: AbortSignal[] = [];
	const extract = spyOn(media, "extractTimelineAudio").mockResolvedValue(new Blob());
	const decode = spyOn(audio, "decodeAudioToFloat32").mockResolvedValue({ samples: new Float32Array(16), sampleRate: 16000 });
	const transcribe = spyOn(transcription.transcriptionService, "transcribe").mockImplementation(({ onProgress, signal }) => {
		signals.push(signal!);
		onProgress?.({ status: "transcribing", progress: 40, message: "" });
		return new Promise((_resolve, reject) => {
			signal?.addEventListener("abort", () => reject(new Error(transcription.TRANSCRIPTION_CANCELLED)), { once: true });
		});
	});
	const buttons = () => [...document.querySelectorAll("button")].map((button) => button.textContent);
	try {
		await act(async () => root.render(<Captions />));
		const generate = [...document.querySelectorAll("button")].find((button) => button.textContent === "Make captions")!;
		await act(async () => {
			generate.dispatchEvent(new dom.MouseEvent("click", { bubbles: true }) as unknown as Event);
			for (let i = 0; i < 40 && !signals.length; i++) await new Promise((resolve) => setTimeout(resolve, 5));
		});
		expect(buttons()).toContain("Transcribing... 40%");
		// Another tab and back: the panel is made again and still shows the run, with its Cancel.
		await act(async () => root.render(<div />));
		await act(async () => root.render(<Captions />));
		expect(buttons()).toContain("Transcribing... 40%");
		expect(buttons()).not.toContain("Make captions");
		const cancel = [...document.querySelectorAll("button")].find((button) => button.textContent === "Cancel")!;
		expect(cancel).toBeDefined();
		await click(cancel);
		await act(async () => { for (let i = 0; i < 20 && !buttons().includes("Make captions"); i++) await new Promise((resolve) => setTimeout(resolve, 5)); });
		expect(signals[0].aborted).toBe(true);
		expect(buttons()).toContain("Make captions");
		expect(buttons()).not.toContain("Cancel");
		expect(document.querySelector('[role="alert"]')).toBeNull();
		expect(tracks().overlay.map(({ id }) => id)).toEqual(["captions"]);
	} finally {
		extract.mockRestore();
		decode.mockRestore();
		transcribe.mockRestore();
	}
});

test("Cancel while the timeline's sound is read brings Generate back at once, and nothing is heard after (#1647)", async () => {
	const [media, audio, transcription, { Captions }] = await Promise.all([
		import("@/media/mediabunny"), import("@/media/audio"),
		import("@/services/transcription/service"), import("@/subtitles/components/assets-view"),
	]);
	const reading = Promise.withResolvers<Blob>();
	const extract = spyOn(media, "extractTimelineAudio").mockReturnValue(reading.promise);
	const decode = spyOn(audio, "decodeAudioToFloat32").mockResolvedValue({ samples: new Float32Array(16), sampleRate: 16000 });
	const transcribe = spyOn(transcription.transcriptionService, "transcribe");
	const buttons = () => [...document.querySelectorAll("button")].map((button) => button.textContent);
	try {
		await act(async () => root.render(<Captions />));
		await click([...document.querySelectorAll("button")].find((button) => button.textContent === "Make captions")!);
		expect(extract).toHaveBeenCalledTimes(1);
		await click([...document.querySelectorAll("button")].find((button) => button.textContent === "Cancel")!);
		expect(buttons()).toContain("Make captions");
		await act(async () => {
			reading.resolve(new Blob());
			await new Promise((resolve) => setTimeout(resolve, 10));
		});
		expect(decode).not.toHaveBeenCalled();
		expect(transcribe).not.toHaveBeenCalled();
		expect(buttons()).toContain("Make captions");
		expect(document.querySelector('[role="alert"]')).toBeNull();
	} finally {
		extract.mockRestore();
		decode.mockRestore();
		transcribe.mockRestore();
	}
});

test("Make captions writes misheard words as the project's glossary says, and highlights its keywords", async () => {
	const [media, audio, transcription, { Captions }] = await Promise.all([
		import("@/media/mediabunny"), import("@/media/audio"),
		import("@/services/transcription/service"), import("@/subtitles/components/assets-view"),
	]);
	const asked: string[] = [];
	const fetchSpy = spyOn(globalThis, "fetch").mockImplementation((async (input: string | URL | Request) => {
		const url = String(input);
		asked.push(url);
		if (url.startsWith("/api/agent/glossary?projectId=p")) return Response.json({ text: "Budi\nrok star -> *Rockstar" });
		throw new Error("offline");
	}) as typeof fetch);
	const extract = spyOn(media, "extractTimelineAudio").mockResolvedValue(new Blob());
	const decode = spyOn(audio, "decodeAudioToFloat32").mockResolvedValue({ samples: new Float32Array(16), sampleRate: 16000 });
	const transcribe = spyOn(transcription.transcriptionService, "transcribe").mockResolvedValue({
		text: "main bareng rok star", language: "id", segments: [{ start: 0, end: 1, text: "main bareng rok star" }],
	});
	try {
		await act(async () => root.render(<Captions />));
		const generate = [...document.querySelectorAll("button")].find((button) => button.textContent === "Make captions")!;
		await act(async () => {
			generate.dispatchEvent(new dom.MouseEvent("click", { bubbles: true }) as unknown as Event);
			for (let i = 0; i < 40 && tracks().overlay.filter((track) => track.type === "text").length < 2; i++) await new Promise((resolve) => setTimeout(resolve, 5));
		});
		expect(asked).toContain("/api/agent/glossary?projectId=p");
		const placed = tracks().overlay.find((track) => track.id !== "captions")!;
		expect(placed.elements.map((element) => (element as { params: { content?: unknown } }).params.content).join(" ")).toBe("main bareng Rockstar");
		const words = placed.elements.flatMap((element) => (element as import("@/timeline").TextElement).caption?.words ?? []);
		expect(words.map(({ text, highlight }) => [text, highlight === true])).toEqual([["main", false], ["bareng", false], ["Rockstar", true]]);
	} finally {
		fetchSpy.mockRestore();
		extract.mockRestore();
		decode.mockRestore();
		transcribe.mockRestore();
	}
});

test("with a speech-to-text service, Generate sends the timeline's sound to it and keeps each word's time", async () => {
	const [media, audio, transcription, { Captions }] = await Promise.all([
		import("@/media/mediabunny"), import("@/media/audio"),
		import("@/services/transcription/service"), import("@/subtitles/components/assets-view"),
	]);
	const sent: { url: string; type: string | null; size: number }[] = [];
	const fetchSpy = spyOn(globalThis, "fetch").mockImplementation((async (input: string | URL | Request, init?: RequestInit) => {
		const url = String(input);
		if (url === "/api/agent/words") return Response.json({ available: true });
		if (url.startsWith("/api/agent/words/timeline?")) {
			sent.push({ url, type: new Headers(init?.headers).get("content-type"), size: (init?.body as Blob).size });
			return Response.json({ words: [
				{ text: "Halo", start: 0.2, end: 0.5 }, { text: "semua.", start: 0.5, end: 0.9 },
				{ text: "Lanjut", start: 2, end: 2.4 },
			], model: "whisper-large-v3" });
		}
		throw new Error("offline");
	}) as typeof fetch);
	const extract = spyOn(media, "extractTimelineAudio").mockResolvedValue(new Blob());
	const decode = spyOn(audio, "decodeAudioToFloat32").mockResolvedValue({ samples: new Float32Array(16000), sampleRate: 16000 });
	const transcribe = spyOn(transcription.transcriptionService, "transcribe");
	try {
		await act(async () => root.render(<Captions />));
		await act(async () => { for (let i = 0; i < 20 && !document.body.textContent?.includes("Recognizer"); i++) await new Promise((resolve) => setTimeout(resolve, 5)); });
		expect(document.querySelector('[aria-label="Recognizer"]')).not.toBeNull();
		const generate = [...document.querySelectorAll("button")].find((button) => button.textContent === "Make captions")!;
		await act(async () => {
			generate.dispatchEvent(new dom.MouseEvent("click", { bubbles: true }) as unknown as Event);
			for (let i = 0; i < 40 && tracks().overlay.filter((track) => track.type === "text").length < 2; i++) await new Promise((resolve) => setTimeout(resolve, 5));
		});
		// The model in this browser is not used, and the language is the one chosen in Setup.
		expect(transcribe).not.toHaveBeenCalled();
		expect(sent).toEqual([{ url: "/api/agent/words/timeline?projectId=p", type: "audio/wav", size: 44 + 16000 * 2 }]);
		const placed = tracks().overlay.find((track) => track.id !== "captions")!.elements as import("@/timeline").TextElement[];
		expect(placed.map((element) => element.params.content)).toEqual(["Halo semua.", "Lanjut"]);
		expect(placed[0].caption?.words).toMatchObject([{ text: "Halo", start: 0, end: 0.3 }, { text: "semua.", start: 0.3, end: 0.7 }]);
		expect(placed[0].caption?.approximate).toBe(false);
	} finally {
		fetchSpy.mockRestore();
		extract.mockRestore();
		decode.mockRestore();
		transcribe.mockRestore();
	}
});

test("takes recorded from the script get their captions from it, without listening; one whose line is gone is told", async () => {
	const [media, transcription, script, { Captions }] = await Promise.all([
		import("@/media/mediabunny"), import("@/services/transcription/service"), import("@/revoice/script-words"), import("@/subtitles/components/assets-view"),
	]);
	const file = (id: string, name: string) => ({ id, name, type: "audio", file: new File([], name), duration: 4, hasAudio: true }) as unknown as import("@/media/types").MediaAsset;
	const take = (mediaId: string, start: number) => ({ ...audio(mediaId, start, 2), mediaId });
	editor.media.setAssets({ assets: [file("a1", "Voice 1 · A01"), file("a2", "Voice 2 · A02"), file("song", "song.mp3")] });
	await act(async () => editor.timeline.updateTracks({ ...tracks(), main: { ...tracks().main, elements: [] }, audio: [{ id: "voice", name: "Voice", type: "audio", muted: false, elements: [take("a1", 0), take("a2", 2)] }, { id: "music", name: "Music", type: "audio", muted: false, elements: [take("song", 0)] }] } as never));
	const said = new Map([["a1", [{ text: "Halo", start: 0.2, end: 0.5 }, { text: "semua.", start: 0.5, end: 0.9 }]], ["a2", [{ text: "Lanjut", start: 0.4, end: 0.8 }]]]);
	const read = spyOn(script, "wordsFromScript").mockImplementation(async () => new Map(said));
	const extract = spyOn(media, "extractTimelineAudio");
	const transcribe = spyOn(transcription.transcriptionService, "transcribe");
	const make = async (until: () => boolean) => {
		const button = [...document.querySelectorAll("button")].find((each) => each.textContent === "Make captions")!;
		await act(async () => {
			button.dispatchEvent(new dom.MouseEvent("click", { bubbles: true }) as unknown as Event);
			for (let i = 0; i < 60 && !until(); i++) await new Promise((resolve) => setTimeout(resolve, 5));
		});
	};
	const made = () => tracks().overlay.filter((track) => track.type === "text" && track.id !== "captions").flatMap((track) => track.elements as import("@/timeline").TextElement[]);
	try {
		await act(async () => root.render(<Captions />));
		expect(document.body.textContent).toContain("Uses the script's text.");
		// The model in this browser stays a choice, and there is no language to choose for the script.
		expect(document.querySelector('[aria-label="Recognizer"]')).not.toBeNull();
		expect(document.querySelector('[aria-label="Language"]')).toBeNull();
		await make(() => made().length >= 2);
		expect(read.mock.calls[0][0].assets.map(({ id }) => id)).toEqual(["a1", "a2"]);
		expect(made().map(({ params, startTime }) => [params.content, startTime])).toEqual([["Halo semua.", t(0.2)], ["Lanjut", t(2.4)]]);
		expect(made().every(({ caption }) => caption?.approximate)).toBe(true);

		said.delete("a2");
		await act(async () => editor.command.undo());
		await make(() => made().length >= 1);
		expect(made().map(({ params }) => params.content)).toEqual(["Halo semua."]);
		expect(document.body.textContent).toContain("Takes left out: 1.");
		// The song's words are not known either: said, in case somebody speaks in it.
		expect(document.body.textContent).toContain("Without captions: song.");

		// A take with words of its own keeps their times; only the script's are guesses.
		editor.media.setAssets({ assets: [{ ...file("a1", "Voice 1 · A01"), words: [{ text: "Halo.", start: 0.1, end: 0.6 }] }, file("a2", "Voice 2 · A02"), file("song", "song.mp3")] });
		said.clear();
		said.set("a2", [{ text: "Lanjut", start: 0.4, end: 0.8 }]);
		await act(async () => editor.command.undo());
		await make(() => made().length >= 2);
		expect(made().map(({ params, caption }) => [params.content, caption?.approximate])).toEqual([["Halo.", false], ["Lanjut", true]]);

		editor.media.setAssets({ assets: [file("a1", "Voice 1 · A01"), file("a2", "Voice 2 · A02"), file("song", "song.mp3")] });
		read.mockImplementationOnce(async () => { throw new Error("The script could not be read (500)"); });
		await act(async () => editor.command.undo());
		await make(() => !!document.querySelector('[role="alert"]'));
		expect(read.mock.calls.at(-1)![0].mustRead).toBe(true);
		expect(document.body.textContent).toContain("The script could not be read.");

		said.clear();
		await make(() => document.body.textContent!.includes("are not in the script"));
		expect(document.body.textContent).toContain("are not in the script any more. Choose another recognizer.");
		expect(made()).toEqual([]);
		expect(extract).not.toHaveBeenCalled();
		expect(transcribe).not.toHaveBeenCalled();
	} finally {
		read.mockRestore();
		extract.mockRestore();
		transcribe.mockRestore();
	}
});

test("the glossary is read when opened, and saved with what it holds", async () => {
	const { GlossaryField } = await import("@/subtitles/components/glossary-field");
	const posted: string[] = [];
	const fetchSpy = spyOn(globalThis, "fetch").mockImplementation((async (input: string | URL | Request, init?: RequestInit) => {
		expect(String(input)).toBe("/api/agent/glossary?projectId=p");
		if (init?.method === "POST") {
			posted.push(String(init.body));
			return Response.json({ ok: true, terms: 1, fixes: 1, problems: [{ line: 2, reason: "a fix needs…" }] });
		}
		return Response.json({ text: null, terms: 0, fixes: 0, problems: [] });
	}) as typeof fetch);
	try {
		await act(async () => root.render(<GlossaryField projectId="p" />));
		// Nothing is asked until the person opens it.
		expect(fetchSpy).not.toHaveBeenCalled();
		const details = document.querySelector("details")!;
		await act(async () => {
			details.open = true;
			details.dispatchEvent(new dom.Event("toggle") as unknown as Event);
			for (let i = 0; i < 20 && !document.querySelector("textarea"); i++) await new Promise((resolve) => setTimeout(resolve, 5));
		});
		const area = document.querySelector("textarea")!;
		const save = [...document.querySelectorAll("button")].find((button) => button.textContent === "Save glossary")!;
		expect(save.disabled).toBe(true);
		await act(async () => {
			const setter = Object.getOwnPropertyDescriptor(dom.HTMLTextAreaElement.prototype, "value")!.set!;
			setter.call(area, "bu di -> Budi\nbroken ->");
			area.dispatchEvent(new dom.Event("input", { bubbles: true }) as unknown as Event);
		});
		expect(save.disabled).toBe(false);
		await click(save);
		await act(async () => { for (let i = 0; i < 20 && !posted.length; i++) await new Promise((resolve) => setTimeout(resolve, 5)); });
		expect(posted).toEqual(["bu di -> Budi\nbroken ->"]);
		expect(document.body.textContent).toContain("Saved: 1 terms, 1 fixes.");
		expect(document.querySelector('[role="alert"]')?.textContent).toBe("Not understood, left out: line 2.");
	} finally {
		fetchSpy.mockRestore();
	}
});

test("the saved glossary fixes the text on the timeline as one Undo step, keeping the words that stay", async () => {
	const { GlossaryField } = await import("@/subtitles/components/glossary-field");
	const fetchSpy = spyOn(globalThis, "fetch").mockImplementation((async () => Response.json({ text: "# names\nhello -> Halo\n*world", terms: 2, fixes: 1, keywords: 1, problems: [] })) as unknown as typeof fetch);
	const words = [{ text: "hello", start: 1, end: 1.6 }, { text: "world", start: 1.6, end: 2.4 }];
	editor.timeline.updateElements({ updates: [{ trackId: "captions", elementId: "hello world", patch: { caption: { approximate: false, words } } }], pushHistory: false });
	const element = () => tracks().overlay[0].elements[0] as import("@/timeline").TextElement;
	const button = (label: string) => [...document.querySelectorAll("button")].find((each) => each.textContent === label)!;
	try {
		await act(async () => root.render(<GlossaryField projectId="p" />));
		const details = document.querySelector("details")!;
		await act(async () => {
			details.open = true;
			details.dispatchEvent(new dom.Event("toggle") as unknown as Event);
			for (let i = 0; i < 20 && !document.querySelector("textarea"); i++) await new Promise((resolve) => setTimeout(resolve, 5));
		});
		await click(button("Fix captions on the timeline"));
		expect(element().params.content).toBe("Halo world");
		expect(element().caption?.words.map(({ text }) => text)).toEqual(["Halo", "world"]);
		expect(element().caption?.words[1]).toMatchObject({ start: 1.6, end: 2.4, highlight: true });
		expect(element().caption?.words[0].highlight).toBeUndefined();
		expect(document.body.textContent).toContain("Updated 1 text clips. Undo puts them back.");
		// Nothing left to fix the second time.
		await click(button("Fix captions on the timeline"));
		expect(document.body.textContent).toContain("No text on the timeline needs a change.");
		editor.command.undo();
		expect(element().params.content).toBe("hello world");
		expect(element().caption?.words[1].highlight).toBeUndefined();
	} finally {
		fetchSpy.mockRestore();
	}
});

test("a glossary of keywords only highlights them in the captions on the timeline", async () => {
	const { GlossaryField } = await import("@/subtitles/components/glossary-field");
	const fetchSpy = spyOn(globalThis, "fetch").mockImplementation((async () => Response.json({ text: "*World", terms: 1, fixes: 0, keywords: 1, problems: [] })) as unknown as typeof fetch);
	const words = [{ text: "hello", start: 1, end: 1.6 }, { text: "world", start: 1.6, end: 2.4 }];
	editor.timeline.updateElements({ updates: [{ trackId: "captions", elementId: "hello world", patch: { caption: { approximate: false, words } } }], pushHistory: false });
	const element = () => tracks().overlay[0].elements[0] as import("@/timeline").TextElement;
	try {
		await act(async () => root.render(<GlossaryField projectId="p" />));
		const details = document.querySelector("details")!;
		await act(async () => {
			details.open = true;
			details.dispatchEvent(new dom.Event("toggle") as unknown as Event);
			for (let i = 0; i < 20 && !document.querySelector("textarea"); i++) await new Promise((resolve) => setTimeout(resolve, 5));
		});
		await click([...document.querySelectorAll("button")].find((each) => each.textContent === "Fix captions on the timeline")!);
		expect(element().params.content).toBe("hello world");
		expect(element().caption?.words.map(({ highlight }) => highlight === true)).toEqual([false, true]);
		expect(document.body.textContent).toContain("Updated 1 text clips. Undo puts them back.");
	} finally {
		fetchSpy.mockRestore();
	}
});

test("imported subtitles highlight the glossary's keywords", async () => {
	const { Captions } = await import("@/subtitles/components/assets-view");
	const fetchSpy = spyOn(globalThis, "fetch").mockImplementation((async (input: string | URL | Request) => {
		if (String(input).startsWith("/api/agent/glossary?projectId=p")) return Response.json({ text: "*world" });
		throw new Error("offline");
	}) as typeof fetch);
	try {
		await act(async () => root.render(<Captions />));
		const input = document.querySelector('input[type="file"]')!;
		Object.defineProperty(input, "files", { configurable: true, value: [new File(["1\n00:00:01,000 --> 00:00:02,000\nHello world!\n"], "talk.srt")] });
		await act(async () => {
			input.dispatchEvent(new dom.Event("change", { bubbles: true }) as unknown as Event);
			for (let i = 0; i < 40 && tracks().overlay.filter((track) => track.type === "text").length < 2; i++) await new Promise((resolve) => setTimeout(resolve, 5));
		});
		const placed = tracks().overlay.find((track) => track.id !== "captions")!.elements[0] as import("@/timeline").TextElement;
		expect(placed.caption?.words.map(({ text, highlight }) => [text, highlight === true])).toEqual([["Hello", false], ["world!", true]]);
	} finally {
		fetchSpy.mockRestore();
	}
});

test("importing the same subtitle file again asks first instead of stacking a copy", async () => {
	const { Captions } = await import("@/subtitles/components/assets-view");
	const srt = `1
00:00:01,000 --> 00:00:02,000
Hello world

2
00:00:02,500 --> 00:00:03,500
Second line
`;
	const textTracks = () => tracks().overlay.filter((track) => track.type === "text").length;
	const button = (label: string) => [...document.querySelectorAll("button")].find((each) => each.textContent === label);
	const importFile = async () => {
		const input = document.querySelector('input[type="file"]')!;
		Object.defineProperty(input, "files", { configurable: true, value: [new File([srt], "talk.srt")] });
		await act(async () => {
			input.dispatchEvent(new dom.Event("change", { bubbles: true }) as unknown as Event);
			for (let i = 0; i < 20 && !document.querySelector('[role="alert"]') && textTracks() < 2; i++) await new Promise((resolve) => setTimeout(resolve, 5));
		});
	};
	await act(async () => root.render(<Captions />));
	await importFile();
	expect(textTracks()).toBe(2);
	expect(document.querySelector('[role="alert"]')).toBeNull();

	await importFile();
	expect(textTracks()).toBe(2);
	expect(document.querySelector('[role="alert"]')?.textContent).toContain("These subtitles are already on the timeline.");
	await click(button("Cancel")!);
	expect(document.querySelector('[role="alert"]')).toBeNull();
	expect(textTracks()).toBe(2);

	await importFile();
	await click(button("Import again")!);
	expect(textTracks()).toBe(3);
	expect(document.querySelector('[role="alert"]')).toBeNull();

	// The answer applies to the scene it was asked about.
	await importFile();
	await act(async () => editor.scenes.switchToScene({ sceneId: "next" }));
	await click(button("Import again")!);
	expect(tracks().overlay).toEqual([]);
	expect(document.body.textContent).toContain("You opened another scene or project.");
});

test("an imported subtitle file is placed once its font has loaded", async () => {
	const [fonts, { Captions }] = await Promise.all([import("@/fonts/google-fonts"), import("@/subtitles/components/assets-view")]);
	const ass = `[Script Info]
PlayResX: 1000
PlayResY: 1000

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, Bold, Alignment
Style: Default,Brand Sans,60,&H00FFFFFF,-1,2

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
Dialogue: 0,0:00:01.00,0:00:02.00,Default,,0,0,0,,Hello world
`;
	const textTracks = () => tracks().overlay.filter((track) => track.type === "text").length;
	const importFile = async () => {
		const input = document.querySelector('input[type="file"]')!;
		Object.defineProperty(input, "files", { configurable: true, value: [new File([ass], "talk.ass")] });
		await act(async () => {
			input.dispatchEvent(new dom.Event("change", { bubbles: true }) as unknown as Event);
			for (let i = 0; i < 20 && load.mock.calls.length === calls; i++) await new Promise((resolve) => setTimeout(resolve, 5));
		});
	};
	let font = Promise.withResolvers<void>();
	let calls = 0;
	const load = spyOn(fonts, "loadFonts").mockImplementation(() => font.promise);
	try {
		await act(async () => root.render(<Captions />));
		await importFile();
		// Measured before the font loads, a cue would be placed by a fallback font's line breaks.
		expect(load).toHaveBeenCalledWith({ families: ["Brand Sans"] });
		expect(textTracks()).toBe(1);
		await act(async () => font.resolve());
		expect(textTracks()).toBe(2);

		// The scene changed while the font loaded: nothing is placed in the other scene.
		font = Promise.withResolvers<void>();
		calls = load.mock.calls.length;
		await importFile();
		await act(async () => editor.scenes.switchToScene({ sceneId: "next" }));
		await act(async () => font.resolve());
		expect(tracks().overlay).toEqual([]);
		expect(document.body.textContent).toContain("You opened another scene or project.");
	} finally {
		load.mockRestore();
	}
});

test("enabling word timings on a trimmed title starts at its first visible word", async () => {
	const { CaptionProperties } = await import("@/text/components/caption-properties");
	const fetchPresets = spyOn(globalThis, "fetch").mockResolvedValue(Response.json([]));
	const current = () => {
		const element = tracks().overlay[0].elements[0];
		if (element.type !== "text") throw new Error("Expected the title");
		return element;
	};
	try {
		await act(async () => root.render(<CaptionProperties element={current()} trackId="captions" />));
		// The word-timings switch, not the presets' "Default for new text" one above it.
		const timings = [...document.querySelectorAll("label")].find((label) => label.textContent === "Caption word timings");
		await click(document.getElementById(timings!.htmlFor)!);
		const caption = current().caption!;
		expect(caption.words.map(({ start, end }) => [start, end])).toEqual([[1, 2], [2, 3]]);
		expect(activeWordIndex(caption.words, 1)).toBe(0);
		editor.command.undo();
		expect(current().caption).toBeUndefined();
		expect(editor.command.canUndo()).toBe(false);
		editor.command.redo();
		expect(current().caption).toEqual(caption);
	} finally {
		fetchPresets.mockRestore();
	}
});

test("a style chip from a title keeps subtitles wrapping", async () => {
	const { CaptionProperties } = await import("@/text/components/caption-properties");
	const { resetDefaultTextPreset } = await import("@/text/default-preset");
	// A preset saved from a plain title: it does not wrap (width 0).
	const presets = [{ name: "Title look", style: { fontSize: 9, "caption.maxWidth": 0 } }];
	const fetchPresets = spyOn(globalThis, "fetch").mockImplementation((async (input: RequestInfo | URL) =>
		Response.json(String(input).includes("default") ? { preset: null } : presets)) as never);
	const current = () => {
		const element = tracks().overlay[0].elements[0];
		if (element.type !== "text") throw new Error("Expected the title");
		return element;
	};
	try {
		resetDefaultTextPreset();
		await act(async () => root.render(<CaptionProperties element={current()} trackId="captions" />));
		const timings = [...document.querySelectorAll("label")].find((label) => label.textContent === "Caption word timings");
		await click(document.getElementById(timings!.htmlFor)!);
		expect(current().caption).toBeDefined();
		await act(async () => root.render(<CaptionProperties element={current()} trackId="captions" />));
		await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
		await click(document.querySelector('[data-preset-chip="Title look"]')!);
		expect(current().params.fontSize).toBe(9);
		expect(Number(current().params["caption.maxWidth"])).toBeGreaterThan(0);
	} finally {
		fetchPresets.mockRestore();
		resetDefaultTextPreset();
	}
});

test("subtitles without a style of their own take the default text preset; a styled file keeps its styles", async () => {
	const { insertCaptionChunksAsTextTrack, loadSubtitleFonts } = await import("@/subtitles/insert");
	const { resetDefaultTextPreset } = await import("@/text/default-preset");
	const read = spyOn(globalThis, "fetch").mockResolvedValue(Response.json({ preset: { name: "Mine", style: { fontSize: 9, color: "#ffcc00" } } }));
	try {
		// The panels the tests above showed read it already (as none).
		resetDefaultTextPreset();
		const captions = [
			{ text: "plain", startTime: 0, duration: 1 },
			{ text: "styled", startTime: 1, duration: 1, style: { color: "#00ff00", fontSize: 4 } },
		];
		const preset = await loadSubtitleFonts(captions);
		expect(preset?.name).toBe("Mine");
		insertCaptionChunksAsTextTrack({ editor, captions, preset });
		const added = tracks().overlay[0].elements.map(({ params }) => [params.content, params.fontSize, params.color]);
		expect(added).toEqual([["plain", 9, "#ffcc00"], ["styled", 4, "#00ff00"]]);
		// The default changed elsewhere since (the agent API, the file, another tab): the next import reads it again (#1167).
		read.mockImplementation((async () => Response.json({ preset: { name: "Other", style: { fontSize: 5, color: "#00aaaa" } } })) as never);
		expect((await loadSubtitleFonts(captions))?.name).toBe("Other");
	} finally {
		read.mockRestore();
		resetDefaultTextPreset();
	}
});

test("Make captions builds the captions from words the recording already has, without reading its sound (#1723)", async () => {
	const [media, transcription, { Captions }] = await Promise.all([
		import("@/media/mediabunny"), import("@/services/transcription/service"), import("@/subtitles/components/assets-view"),
	]);
	editor.media.setAssets({ assets: [{ id: "media-video", name: "video.mp4", type: "video", hasAudio: true, words: [
		{ text: "Halo", start: 0.2, end: 0.5 }, { text: "semua.", start: 0.5, end: 0.9 }, { text: "Lanjut", start: 2, end: 2.4 },
	] } as never, { id: "media-music", name: "music.mp3", type: "audio", words: [] } as never] });
	const fetchSpy = spyOn(globalThis, "fetch").mockImplementation((async (input: string | URL | Request) => {
		if (String(input).startsWith("/api/agent/glossary?projectId=p")) return Response.json({ text: "lanjut -> Lanjutkan" });
		throw new Error("offline");
	}) as typeof fetch);
	const extract = spyOn(media, "extractTimelineAudio");
	const transcribe = spyOn(transcription.transcriptionService, "transcribe");
	try {
		await act(async () => root.render(<Captions />));
		expect(document.body.textContent).toContain("Uses the words this recording already has.");
		const make = [...document.querySelectorAll("button")].find((button) => button.textContent === "Make captions")!;
		await act(async () => {
			make.dispatchEvent(new dom.MouseEvent("click", { bubbles: true }) as unknown as Event);
			for (let i = 0; i < 40 && tracks().overlay.filter((track) => track.type === "text").length < 2; i++) await new Promise((resolve) => setTimeout(resolve, 5));
		});
		expect(extract).not.toHaveBeenCalled();
		expect(transcribe).not.toHaveBeenCalled();
		const placed = tracks().overlay.find((track) => track.id !== "captions")!;
		expect(placed.elements.map((element) => (element as { params: { content?: unknown } }).params.content)).toEqual(["Halo semua.", "Lanjutkan"]);
		expect(placed.elements.map((element) => element.startTime)).toEqual([t(0.2), t(2)]);
	} finally {
		fetchSpy.mockRestore();
		extract.mockRestore();
		transcribe.mockRestore();
	}
});

test("a song unticked under Listen to stays out of the sound captions are made from (#5)", async () => {
	const [media, audioFile, transcription, { Captions }] = await Promise.all([
		import("@/media/mediabunny"), import("@/media/audio"), import("@/services/transcription/service"), import("@/subtitles/components/assets-view"),
	]);
	const { useCaptionSoundsStore } = await import("@/subtitles/caption-choices-store");
	await act(async () => {
		editor.media.setAssets({ assets: [{ id: "media-video", name: "video.mp4", type: "video", hasAudio: true } as never, { id: "media-music", name: "song.mp3", type: "audio" } as never] });
		editor.timeline.updateTracks({ ...tracks(), audio: [{ id: "music", name: "Music", type: "audio", muted: false, elements: [audio("music", 0, 4, 0.5)] }] } as never);
	});
	const extract = spyOn(media, "extractTimelineAudio").mockResolvedValue(new Blob());
	const decode = spyOn(audioFile, "decodeAudioToFloat32").mockResolvedValue({ samples: new Float32Array(16), sampleRate: 16000 });
	const transcribe = spyOn(transcription.transcriptionService, "transcribe").mockResolvedValue({ text: "", segments: [], language: "en" } as TranscriptionResult);
	try {
		await act(async () => root.render(<Captions />));
		const boxes = () => [...document.querySelectorAll('ul[aria-label="Listen to"] li')].map((row) => [row.textContent, row.querySelector("[role=checkbox]")?.getAttribute("aria-checked")]);
		expect(boxes()).toEqual([["video.mp4", "true"], ["song.mp3", "true"]]);
		const song = document.querySelectorAll('ul[aria-label="Listen to"] [role=checkbox]')[1];
		await click(song);
		expect(boxes()[1]).toEqual(["song.mp3", "false"]);
		await click([...document.querySelectorAll("button")].find((button) => button.textContent === "Make captions")!);
		const muted = extract.mock.calls[0][0].tracks.audio.flatMap(({ elements }) => elements.map(({ name, params }) => [name, params.muted === true]));
		expect(muted).toEqual([["music", true]]);
		// The song on the timeline still plays.
		expect(tracks().audio.flatMap(({ elements }) => elements.map(({ params }) => params.muted === true))).toEqual([false]);
	} finally {
		useCaptionSoundsStore.setState({ choices: {} });
		extract.mockRestore();
		decode.mockRestore();
		transcribe.mockRestore();
	}
});
