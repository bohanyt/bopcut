import type { Metadata } from "next";
import { pageMetadata } from "@/app/metadata";
import { BasePage } from "@/app/base-page";
import { PolicySections } from "@/app/policy-sections";
import { getServerI18n } from "@/i18n/server";

export async function generateMetadata(): Promise<Metadata> {
	const { t } = await getServerI18n();
	return pageMetadata({ openGraph: { type: "website" } }, {
		title: t("site.pageTitle", { title: t("privacy.title") }),
		description: t("privacy.description"),
	});
}

export default async function PrivacyPage() {
	const { t } = await getServerI18n();
	return (
		<BasePage title={t("privacy.title")} description={t("privacy.description")}>
			<PolicySections
				sections={[
					{ heading: t("privacy.localHeading"), paragraphs: [t("privacy.local"), t("privacy.hosted")] },
					{ heading: t("privacy.noTrackingHeading"), paragraphs: [t("privacy.noTracking")] },
					{
						heading: t("privacy.outsideHeading"),
						paragraphs: [t("privacy.outsideIntro")],
						items: [t("privacy.outsideLinks"), t("privacy.outsideWords"), t("privacy.outsideAi"), t("privacy.outsideVoice"), t("privacy.outsideLibraries")],
						after: t("privacy.outsideTerms"),
					},
					{ heading: t("privacy.browserHeading"), paragraphs: [t("privacy.browser")] },
				]}
				contact={{ heading: t("privacy.contactHeading"), before: t("privacy.contact"), link: t("privacy.repository") }}
				date={t("privacy.date")}
			/>
		</BasePage>
	);
}
