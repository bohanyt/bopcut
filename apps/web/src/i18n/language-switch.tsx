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
import { useI18n } from "./provider";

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
						if ((value === "en" || value === "id") && value !== locale) {
							// The server's texts are fetched again once the cookie holds the new language.
							void setLocale(value).then((switched) => {
								if (switched && refreshOnChange) router.refresh();
							});
						}
					}}
				>
					<DropdownMenuRadioItem value="en" lang="en">{t("language.en")}</DropdownMenuRadioItem>
					<DropdownMenuRadioItem value="id" lang="id">{t("language.id")}</DropdownMenuRadioItem>
				</DropdownMenuRadioGroup>
			</DropdownMenuContent>
		</DropdownMenu>
	);
}
