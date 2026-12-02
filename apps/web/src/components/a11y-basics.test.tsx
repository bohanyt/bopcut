import { describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { LocaleProvider } from "@/i18n/provider";
import { Footer } from "./footer";
import { Slider } from "./ui/slider";

const read = (relative: string) => Bun.file(new URL(relative, import.meta.url)).text();

describe("names for screen readers", () => {
	test("a slider's name is on its thumb, the part with role slider that takes focus", () => {
		const html = renderToStaticMarkup(<Slider aria-label="Timeline zoom" value={[0.5]} min={0} max={1} step={0.01} />);
		const thumb = /<[^>]*role="slider"[^>]*>/.exec(html)?.[0] ?? "";
		expect(thumb).toContain('aria-label="Timeline zoom"');
		expect(html.match(/aria-label=/g)).toHaveLength(1);
		const labelled = renderToStaticMarkup(<Slider aria-labelledby="zoom-label" value={[0.5]} />);
		expect(/<[^>]*role="slider"[^>]*>/.exec(labelled)?.[0]).toContain('aria-labelledby="zoom-label"');
	});

	test("the footer's GitHub icon link is named", () => {
		const html = renderToStaticMarkup(<LocaleProvider initialLocale="en"><Footer /></LocaleProvider>);
		expect(/<a [^>]*target="_blank"[^>]*>/.exec(html)?.[0]).toContain('aria-label="GitHub"');
	});
});

/** sRGB contrast ratio of two `hsl(...)` colors (WCAG 2). */
function contrast(a: string, b: string): number {
	const luminance = (color: string) => {
		const [h, s, l] = (color.match(/[\d.]+/g) ?? []).map(Number);
		const k = (n: number) => (n + h / 30) % 12;
		const sat = s / 100;
		const light = l / 100;
		const f = (n: number) => light - sat * Math.min(light, 1 - light) * Math.max(-1, Math.min(k(n) - 3, 9 - k(n), 1));
		const [r, g, bl] = [f(0), f(8), f(4)].map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
		return 0.2126 * r + 0.7152 * g + 0.0722 * bl;
	};
	const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p);
	return (x + 0.05) / (y + 0.05);
}

describe("light theme contrast", () => {
	test("muted text reaches 4.5:1 on the page, card and accent backgrounds, also in panels", async () => {
		const css = await read("../app/globals.css");
		const block = (selector: string) => {
			const start = css.indexOf(`${selector} {`);
			return css.slice(start, css.indexOf("}", start));
		};
		const token = (body: string, name: string) => new RegExp(`--${name}: (hsl\\([^)]*\\))`).exec(body)?.[1] ?? "";
		for (const selector of [":root", ".panel"]) {
			const body = block(selector);
			const muted = token(body, "muted-foreground");
			for (const background of ["background", "card", "accent"]) {
				expect(`${selector} ${background} ${contrast(muted, token(body, background)).toFixed(2)}`).toMatch(new RegExp(`^\\${selector} ${background} (4\\.[5-9]|[5-9]\\.)`));
			}
		}
	});

	test("a chosen web image filter keeps readable text; the blue border marks it", async () => {
		const search = await read("../media/web-image-search.tsx");
		expect(search).toContain("data-[state=on]:border-primary data-[state=on]:text-foreground");
	});
});
