import type { Metadata } from "next";
import { pageMetadata } from "@/app/metadata";
import { BasePage } from "@/app/base-page";
import { PolicySections } from "@/app/policy-sections";
import { getServerI18n } from "@/i18n/server";

export async function generateMetadata(): Promise<Metadata> {
	const { t } = await getServerI18n();
	return pageMetadata({ openGraph: { type: "website" } }, {
		title: t("site.pageTitle", { title: t("terms.title") }),
		description: t("terms.description"),
	});
}

export default async function TermsPage() {
	const { t } = await getServerI18n();
	return (
		<BasePage title={t("terms.title")} description={t("terms.description")}>
			<PolicySections
				sections={[
					{ heading: t("terms.contentHeading"), paragraphs: [t("terms.content")] },
					{ heading: t("terms.licenseHeading"), paragraphs: [t("terms.license")] },
					{ heading: t("terms.responsibilityHeading"), paragraphs: [t("terms.responsibility")] },
					{ heading: t("terms.warrantyHeading"), paragraphs: [t("terms.warranty")] },
					{ heading: t("terms.changesHeading"), paragraphs: [t("terms.changes")] },
				]}
				contact={{ heading: t("terms.contactHeading"), before: t("terms.contact"), link: t("terms.repository") }}
				date={t("terms.date")}
			/>
		</BasePage>
	);
}
