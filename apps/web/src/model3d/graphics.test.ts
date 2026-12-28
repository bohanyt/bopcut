import { expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { isModelContextLost, loadModelTools, loadedModelTools, modelGraphics, modelRenderSize, onModelGraphicsRetry, retryModelGraphics, setModelContextLost } from "./graphics";

test("the three.js model code loads once, and is then at hand without waiting", async () => {
	const loading = loadModelTools();
	expect(loadModelTools()).toBe(loading);
	const tools = await loading;
	expect(loadedModelTools()).toBe(tools);
	expect(tools.renderModel3d).toBeFunction();
	expect(tools.pickPart).toBeFunction();
});

test("retrying model graphics releases the renderer only after the context was lost", () => {
	const retired: string[] = [];
	const changes: boolean[] = [];
	const unsubscribe = modelGraphics.subscribe(() => changes.push(modelGraphics.getSnapshot()));
	const restore = onModelGraphicsRetry(() => retired.push("renderer"));
	try {
		retryModelGraphics();
		expect(retired).toEqual([]);
		setModelContextLost(true);
		retryModelGraphics();
		expect(retired).toEqual(["renderer"]);
		expect(isModelContextLost()).toBe(false);
		expect(changes).toEqual([true, false]);
	} finally {
		unsubscribe();
		restore();
	}
});

test("a model's picture is as large as the preview's quality asks for, and whole in an export", () => {
	const frame = (renderScale: number) => ({ width: 1080, height: 1920, outputWidth: 1080 * renderScale, outputHeight: 1920 * renderScale, renderScale });
	expect(modelRenderSize("file", frame(1))).toEqual({ width: 1080, height: 1920, pixelScale: 1 });
	expect(modelRenderSize("file", frame(0.5))).toEqual({ width: 540, height: 960, pixelScale: 0.5 });
	// A larger export is drawn sharper, up to a limit.
	expect(modelRenderSize("file", frame(2))).toEqual({ width: 1152, height: 2048, pixelScale: 1152 / 1080 });
	expect(modelRenderSize("fit", frame(1))).toEqual({ width: 1024, height: 1024, pixelScale: 1024 / 1080 });
	expect(modelRenderSize(undefined, frame(0.25))).toEqual({ width: 256, height: 256, pixelScale: 256 / 1080 });
});

test("outside the model code, nothing loads three.js up front", () => {
	// Files that need three.js; the rest reach them through loadModelTools (or import types only).
	const heavy = new Set(["render.ts", "pose.ts", "file-lights.ts", "baked-light.ts", "flat-light.ts", "toon-light.ts", "outline.ts", "average.ts", "camera-look.ts", "surroundings.ts", "mirror.ts", "stage.ts", "formats.ts", "pixel-textures.ts", "space.ts", "space-cards.ts", "space-lights.ts", "space-pick.ts", "letters.ts", "text-model.ts", "hold-solver.ts", "hold-keys.ts", "three-tools.ts", "ready.ts"].map((name) => path.join("model3d", name)));
	const src = path.join(import.meta.dir, "..");
	const offenders: string[] = [];
	const walk = (dir: string) => {
		for (const entry of readdirSync(dir, { withFileTypes: true })) {
			const full = path.join(dir, entry.name);
			if (entry.isDirectory()) walk(full);
			else if (/\.tsx?$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name) && !heavy.has(path.relative(src, full))) {
				const text = readFileSync(full, "utf8");
				const imports = text.match(/^import\s+(?!type\b)[^;]*?from\s+["']([^"']+)["']/gm) ?? [];
				for (const statement of imports) {
					const from = /from\s+["']([^"']+)["']/.exec(statement)?.[1] ?? "";
					if (from === "three" || from.startsWith("three/") || /model3d\/(render|pose|file-lights|baked-light|flat-light|toon-light|outline|average|camera-look|surroundings|mirror|stage|formats|pixel-textures|space|space-cards|space-lights|letters|text-model|hold-solver|hold-keys|three-tools)$/.test(from) ||
						(full.includes(`${path.sep}model3d${path.sep}`) && /^\.\/(render|pose|file-lights|baked-light|flat-light|toon-light|outline|average|camera-look|surroundings|mirror|stage|formats|pixel-textures|space|space-cards|space-lights|letters|text-model|hold-solver|hold-keys|three-tools)$/.test(from))) {
						offenders.push(`${path.relative(src, full)}: ${from}`);
					}
				}
			}
		}
	};
	walk(src);
	expect(offenders).toEqual([]);
});
