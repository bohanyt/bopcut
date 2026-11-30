import { expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { LocaleProvider } from "@/i18n/provider";
import { PUBLIC_SITE } from "@/site/brand";
import { Footer } from "./footer";

test("the footer links to bopcut's public pages and repository, not to OpenCut's", () => {
	const html = renderToStaticMarkup(<LocaleProvider initialLocale="en"><Footer /></LocaleProvider>);
	for (const url of [PUBLIC_SITE.home, PUBLIC_SITE.privacy, PUBLIC_SITE.terms, "https://github.com/bohanyt/bopcut"]) {
		expect(html).toContain(`href="${url}"`);
	}
	expect(html).not.toMatch(/opencut|discord\.com|x\.com\//i);
	expect(html).not.toMatch(/href="\/(blog|roadmap|sponsors|contributors|privacy|terms)"/);
});
