import { ThemeProvider } from "next-themes";
import { getServerI18n } from "@/i18n/server";
import { LocaleProvider } from "@/i18n/provider";
import "./globals.css";
import "./editor-looks.css";
import { Toaster } from "../components/ui/sonner";
import { TooltipProvider } from "../components/ui/tooltip";
import { baseMetaData, pageMetadata } from "./metadata";
import { SITE_INFO } from "@/site/brand";
import { Inter } from "next/font/google";

const siteFont = Inter({ subsets: ["latin"] });

export async function generateMetadata() {
	const { t } = await getServerI18n();
	return pageMetadata(baseMetaData, { title: SITE_INFO.title, description: t("site.description") });
}

export default async function RootLayout({
	children,
}: Readonly<{
	children: React.ReactNode;
}>) {
	const { locale, style } = await getServerI18n();

	return (
		<html lang={locale} data-editor-style={style} suppressHydrationWarning>
			<body className={`${siteFont.className} font-sans antialiased`}>
				<ThemeProvider
					attribute="class"
					defaultTheme="system"
					disableTransitionOnChange={true}
				>
					<LocaleProvider initialLocale={locale} initialStyle={style}>
						<TooltipProvider>
							<Toaster />
							{children}
						</TooltipProvider>
					</LocaleProvider>
				</ThemeProvider>
			</body>
		</html>
	);
}
