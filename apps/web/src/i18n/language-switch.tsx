"use client";

import { useRouter } from "next/navigation";
import { Languages } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
	DropdownMenu,
	DropdownMenuContent,
	DropdownMenuRadioGroup,
	DropdownMenuRadioItem,
	DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import type { Locale } from "./locale";
import { useI18n } from "./provider";

/**
 * Switches to the picked language. With `refresh`, the server's texts on the page are fetched again,
 * only once the switch applied (the cookie then holds the new language).
 */
export async function switchLanguage(
	value: string,
	{ locale, setLocale, refresh }: { locale: Locale; setLocale: (locale: Locale) => Promise<boolean>; refresh?: () => void },
): Promise<void> {
	if ((value !== "en" && value !== "id") || value === locale) return;
	if ((await setLocale(value)) && refresh) refresh();
}

export function LanguageSwitch({ refreshOnChange = false }: { refreshOnChange?: boolean }) {
	const router = useRouter();
	const { locale, setLocale, t } = useI18n();

	return (
		<DropdownMenu modal={false}>
			<DropdownMenuTrigger asChild>
				<Button variant="ghost" size="sm" data-language-switch aria-label={t("language.label")} title={t("language.label")}>
					<Languages className="size-4" />
					{/* On a phone the icon alone leaves the home tabs room; the button keeps its label. */}
					<span className="hidden sm:inline">{t(locale === "en" ? "language.enShort" : "language.idShort")}</span>
				</Button>
			</DropdownMenuTrigger>
			<DropdownMenuContent data-language-switch align="end">
				<DropdownMenuRadioGroup
					value={locale}
					onValueChange={(value) => {
						void switchLanguage(value, { locale, setLocale, ...(refreshOnChange && { refresh: () => router.refresh() }) });
					}}
				>
					<DropdownMenuRadioItem value="en" lang="en">{t("language.en")}</DropdownMenuRadioItem>
					<DropdownMenuRadioItem value="id" lang="id">{t("language.id")}</DropdownMenuRadioItem>
				</DropdownMenuRadioGroup>
			</DropdownMenuContent>
		</DropdownMenu>
	);
}
