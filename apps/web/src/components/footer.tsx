"use client";

import { useI18n } from "@/i18n/provider";
import Link from "next/link";
import { GithubIcon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import Image from "next/image";
import { DEFAULT_LOGO_URL, PUBLIC_SITE } from "@/site/brand";
import { SOCIAL_LINKS } from "@/site/social";
import type { StaticMessageKey } from "@/i18n/translate";

type Category = "resources" | "company";

interface FooterLink {
	label: StaticMessageKey;
	href: string;
}

type CategoryLinks = Record<Category, FooterLink[]>;

const links: CategoryLinks = {
	resources: [
		{ label: "footer.changelog", href: "/changelog" },
		{ label: "footer.privacy", href: PUBLIC_SITE.privacy },
		{ label: "footer.terms", href: PUBLIC_SITE.terms },
	],
	company: [
		{ label: "footer.brand", href: "/brand" },
		{ label: "footer.about", href: PUBLIC_SITE.home },
		{ label: "footer.source", href: SOCIAL_LINKS.github },
	],
};

export function Footer() {
	const { t } = useI18n();
	return (
		<footer className="bg-background border-t">
			<div className="mx-auto max-w-5xl px-8 py-10">
				<div className="mb-8 grid grid-cols-1 gap-12 md:grid-cols-2">
					{/* Brand Section */}
					<div className="max-w-sm md:col-span-1">
						<div className="mb-4 flex items-center justify-start gap-2">
							<Image
								src={DEFAULT_LOGO_URL}
								alt=""
								width={24}
								height={24}
								className="rounded"
							/>
							<span className="text-lg font-bold">bopcut</span>
						</div>
						<p className="text-muted-foreground mb-5 text-sm md:text-left">
							{t("footer.tagline")}
						</p>
						<div className="flex justify-start gap-3">
							<Link
								aria-label="GitHub"
								href={SOCIAL_LINKS.github}
								className="text-muted-foreground hover:text-foreground transition-colors"
								target="_blank"
								rel="noopener noreferrer"
							>
								<HugeiconsIcon icon={GithubIcon} aria-hidden="true" className="size-5" />
							</Link>
						</div>
					</div>

					<div className="flex items-start justify-start gap-12 py-2">
						{(Object.keys(links) as Category[]).map((category) => (
							<div key={category} className="flex flex-col gap-2">
								<h3 className="text-foreground font-semibold">
									{t(`footer.${category}`)}
								</h3>
								<ul className="space-y-2 text-sm">
									{links[category].map((link) => (
										<li key={link.href}>
											<Link
												href={link.href}
												className="text-muted-foreground hover:text-foreground transition-colors"
												target={
													link.href.startsWith("http") ? "_blank" : undefined
												}
												rel={
													link.href.startsWith("http")
														? "noopener noreferrer"
														: undefined
												}
											>
												{t(link.label)}
											</Link>
										</li>
									))}
								</ul>
							</div>
						))}
					</div>
				</div>

				{/* Bottom Section */}
				<div className="flex flex-col items-start justify-between gap-4 pt-2 md:flex-row">
					<div className="text-muted-foreground flex items-center gap-4 text-sm">
						<span>
							{t("footer.copyright", { year: new Date().getFullYear() })}
						</span>
					</div>
				</div>
			</div>
		</footer>
	);
}
