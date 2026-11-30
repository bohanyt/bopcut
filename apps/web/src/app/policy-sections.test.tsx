import { expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { en } from "@/i18n/en";
import { id } from "@/i18n/id";
import { PolicySections } from "./policy-sections";

test("the privacy and terms pages send questions to bopcut's GitHub issues", () => {
	const html = renderToStaticMarkup(
		<PolicySections
			sections={[{ heading: "Outside", paragraphs: ["Only when"], items: ["Links", "Words"], after: "Their own policies" }]}
			contact={{ heading: "Questions", before: "Ask on", link: "GitHub" }}
			date="Last updated"
		/>,
	);
	expect(html).toContain('href="https://github.com/bohanyt/bopcut/issues"');
	expect(html).toContain("<li>Links</li>");
	expect(html).toContain("Their own policies");
});

test("the policy text is bopcut's, in both languages, without OpenCut's service or contact", () => {
	for (const strings of [en, id] as Record<string, string>[]) {
		const policy = Object.entries(strings).filter(([key]) => key.startsWith("privacy.") || key.startsWith("terms."));
		expect(policy.length).toBeGreaterThan(30);
		const text = policy.map(([, value]) => value).join("\n");
		expect(text).not.toMatch(/opencut\.app|Databuddy|IndexedDB/i);
		expect(strings["site.pageTitle"]).toBe("{title} - bopcut");
	}
	expect(Object.keys(en).filter((key) => key.startsWith("privacy.") || key.startsWith("terms.")).sort())
		.toEqual(Object.keys(id).filter((key) => key.startsWith("privacy.") || key.startsWith("terms.")).sort());
});
