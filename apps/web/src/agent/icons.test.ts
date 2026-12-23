import { afterEach, describe, expect, spyOn, test } from "bun:test";
import type { AgentElement } from "./elements";
import { bestEmoji, EMOJI_SCALE, loadElementIcon } from "./icons";

let fetchSpy: ReturnType<typeof spyOn> | null = null;
afterEach(() => { fetchSpy?.mockRestore(); fetchSpy = null; });

/** The icon library with these emoji: its search looks for the words anywhere in a name, as the real one does. */
function library(names: string[], status = 200) {
	const asked: string[] = [];
	fetchSpy = spyOn(globalThis, "fetch").mockImplementation((async (input: RequestInfo | URL) => {
		const url = new URL(String(input));
		asked.push(url.pathname);
		if (status !== 200) return new Response("busy", { status });
		if (url.pathname === "/search") return Response.json({ icons: names.filter((name) => name.includes(url.searchParams.get("query")!.replaceAll(" ", "-"))).map((name) => `fluent-emoji-flat:${name}`) });
		const [, set, file] = url.pathname.split("/");
		return set === "lucide" || names.includes(file.replace(".svg", "")) ? new Response(`<svg>${file}</svg>`) : new Response("none", { status: 404 });
	}) as never);
	return asked;
}
const element = (more: Partial<AgentElement>): AgentElement => ({ name: "Icon", start: 0, duration: 1, ...more }) as AgentElement;

describe("an icon by the word for a thing", () => {
	test("a thing becomes its colour emoji, at a sticker's size (L026)", async () => {
		library(["cat", "cat-face", "black-cat"]);
		const cat = element({ icon: { name: "Cat" }, params: { opacity: 0.9 } });
		await loadElementIcon(cat);
		expect(cat.icon).toEqual({ name: "fluent-emoji-flat:cat", svg: "<svg>cat.svg</svg>" });
		expect(cat.params).toEqual({ opacity: 0.9, "transform.scaleX": EMOJI_SCALE, "transform.scaleY": EMOJI_SCALE });
	});

	test("what people call a thing is known without a search", async () => {
		const asked = library(["automobile", "tram-car", "mobile-phone"]);
		for (const [word, name] of [["car", "automobile"], ["cars", "automobile"], ["phone", "mobile-phone"]]) {
			const thing = element({ icon: { name: word } });
			await loadElementIcon(thing);
			expect(thing.icon!.name).toBe(`fluent-emoji-flat:${name}`);
		}
		expect(asked).not.toContain("/search");
	});

	test("a size that was given is kept", async () => {
		library(["cat"]);
		const sized = element({ icon: { name: "cat" }, size: [300, 300] }), scaled = element({ icon: { name: "cat" }, params: { "transform.scaleX": 0.5, "transform.scaleY": 0.5 } });
		await loadElementIcon(sized);
		await loadElementIcon(scaled);
		expect(sized.params).toBeUndefined();
		expect(scaled.params).toEqual({ "transform.scaleX": 0.5, "transform.scaleY": 0.5 });
	});

	test("a full name is that icon, as before", async () => {
		library([]);
		const star = element({ icon: { name: "lucide:star", color: "#ffffff" } });
		await loadElementIcon(star);
		expect(star).toEqual(element({ icon: { name: "lucide:star", color: "#ffffff", svg: "<svg>star.svg</svg>" } }));
	});

	test("the search's names match whole words only, without skin tones", () => {
		expect(bestEmoji(["cooking", "baking-kit"], "king")).toBeUndefined();
		expect(bestEmoji(["waving-hand-dark", "waving-hand", "hand-waving-a-flag"], "waving-hand")).toBe("waving-hand");
		expect(bestEmoji(["hot-dog", "dog"], "dogs")).toBe("dog");
	});

	test("an unknown thing says what to try, and a busy library says to try again", async () => {
		library([]);
		await expect(loadElementIcon(element({ icon: { name: "gadget" } }))).rejects.toThrow('no emoji is called "gadget". Use a plain English word');
		library([], 429);
		await expect(loadElementIcon(element({ icon: { name: "car" } }))).rejects.toThrow("Try again in a minute");
		fetchSpy!.mockRejectedValue(new TypeError("Failed to fetch") as never);
		await expect(loadElementIcon(element({ icon: { name: "car" } }))).rejects.toThrow("Try again in a minute");
	});
});
