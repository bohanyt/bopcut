import type { ReactNode } from "react";
import { Separator } from "@/components/ui/separator";
import { SOCIAL_LINKS } from "@/site/social";

export type PolicySection = { heading: string; paragraphs?: string[]; items?: string[]; after?: string };

/** The sections of the privacy and terms pages, then where to ask, then when they changed last. */
export function PolicySections({ sections, contact, date }: { sections: PolicySection[]; contact: { heading: string; before: string; link: string }; date: string }) {
	return (
		<>
			{sections.map((section) => (
				<section key={section.heading} className="flex flex-col gap-3">
					<h2 className="text-2xl font-semibold">{section.heading}</h2>
					{section.paragraphs?.map((paragraph) => <p key={paragraph}>{paragraph}</p>)}
					{section.items && (
						<ul className="list-disc space-y-2 pl-6">
							{section.items.map((item) => <li key={item}>{item}</li>)}
						</ul>
					)}
					{section.after && <p className="text-muted-foreground">{section.after}</p>}
				</section>
			))}
			<section className="flex flex-col gap-3">
				<h2 className="text-2xl font-semibold">{contact.heading}</h2>
				<p>
					{contact.before}{" "}
					<ExternalLink href={`${SOCIAL_LINKS.github}/issues`}>{contact.link}</ExternalLink>.
				</p>
			</section>
			<Separator />
			<p className="text-muted-foreground text-sm">{date}</p>
		</>
	);
}

function ExternalLink({ href, children }: { href: string; children: ReactNode }) {
	return (
		<a href={href} target="_blank" rel="noopener noreferrer" className="text-primary hover:underline">
			{children}
		</a>
	);
}
