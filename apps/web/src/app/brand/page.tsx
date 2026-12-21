"use client";

import { useI18n } from "@/i18n/provider";

import type { StaticMessageKey } from "@/i18n/translate";
import type { CSSProperties } from "react";
import Image from "next/image";
import { Download } from "lucide-react";
import { BasePage } from "@/app/base-page";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { cn } from "@/utils/ui";

function downloadAsset(src: string) {
	const filename = src.split("/").pop() ?? "asset.svg";
	const a = document.createElement("a");
	a.href = src;
	a.download = filename;
	a.click();
}

const ALL_ASSETS = () => ASSET_SECTIONS.flatMap((s) => s.assets);

type AssetTheme = "dark" | "light" | "icon";

interface AssetVariant {
	src: string;
	theme: AssetTheme;
	label: StaticMessageKey;
	width: number;
	height: number;
}

interface AssetSection {
	title: StaticMessageKey;
	description: StaticMessageKey;
	cols: "1" | "2";
	assets: AssetVariant[];
}

const ASSET_SECTIONS: AssetSection[] = [
	{
		title: "brand.symbol",
		description: "brand.symbolDescription",
		cols: "2",
		assets: [
			{ src: "/logos/bopcut/logo.svg", theme: "dark", label: "brand.symbol", width: 240, height: 240 },
			{ src: "/logos/bopcut/logo-small.svg", theme: "dark", label: "brand.symbolSmall", width: 48, height: 48 },
		],
	},
	{
		title: "brand.lockup",
		description: "brand.lockupDescription",
		cols: "2",
		assets: [
			{ src: "/logos/bopcut/lockup.svg", theme: "dark", label: "brand.lockup", width: 418, height: 96 },
			{ src: "/logos/bopcut/lockup-dark.svg", theme: "light", label: "brand.lockup", width: 418, height: 96 },
		],
	},
];

export default function BrandPage() {
	const { t } = useI18n();
	return (
		<BasePage
			maxWidth="6xl"
			title={t("footer.brand")}
			description={t("brand.intro")}
			action={
				<Button
					variant="outline"
					size="lg"
					className="mx-auto gap-2"
					onClick={() => {
						ALL_ASSETS().forEach((asset, i) => {
							setTimeout(() => downloadAsset(asset.src), i * 200);
						});
					}}
				>
					<Download />
					{t("brand.downloadAll")}
				</Button>
			}
		>
			<div className="flex flex-col gap-10">
				{ASSET_SECTIONS.map((section) => (
					<div key={section.title} className="flex flex-col gap-4">
						<div className="flex flex-col gap-1">
							<h2 className="font-semibold text-lg">{t(section.title)}</h2>
							<p className="text-muted-foreground text-sm">
								{t(section.description)}
							</p>
						</div>
						<div
							className={cn(
								"grid gap-3",
								section.cols === "2"
									? "grid-cols-1 sm:grid-cols-2"
									: "grid-cols-1",
							)}
						>
							{section.assets.map((variant) => (
								<AssetCard key={variant.src} variant={variant} />
							))}
						</div>
					</div>
				))}
			</div>

		</BasePage>
	);
}

const CHECKER_STYLES: Record<"dark" | "light", CSSProperties> = {
	light: {
		backgroundImage:
			"linear-gradient(45deg, #292929 25%, transparent 25%), linear-gradient(-45deg, #292929 25%, transparent 25%), linear-gradient(45deg, transparent 75%, #292929 75%), linear-gradient(-45deg, transparent 75%, #292929 75%)",
		backgroundSize: "18px 18px",
		backgroundPosition: "0 0, 0 9px, 9px -9px, -9px 0px",
		backgroundColor: "#000",
	},
	dark: {
		backgroundImage:
			"linear-gradient(45deg, #e0e0e0 25%, transparent 25%), linear-gradient(-45deg, #e0e0e0 25%, transparent 25%), linear-gradient(45deg, transparent 75%, #e0e0e0 75%), linear-gradient(-45deg, transparent 75%, #e0e0e0 75%)",
		backgroundSize: "18px 18px",
		backgroundPosition: "0 0, 0 9px, 9px -9px, -9px 0px",
		backgroundColor: "#f5f5f5",
	},
};

function AssetCard({ variant }: { variant: AssetVariant }) {
	const { t } = useI18n();
	return (
		<Card
			className="group relative overflow-hidden"
			style={
				variant.theme === "icon" ? undefined : CHECKER_STYLES[variant.theme]
			}
		>
			<div className="flex h-56 items-center justify-center px-12 py-8">
				<Image
					src={variant.src}
					alt={t(variant.label)}
					width={variant.width}
					height={variant.height}
					className="max-h-32 w-auto select-none rounded-xl object-contain"
					draggable={false}
					unoptimized
				/>
			</div>

			<Button
				variant="outline"
				aria-label={t("header.downloadLogo")}
				size="icon"
				className="absolute top-2 right-2 opacity-0 group-hover:opacity-100 focus-visible:opacity-100 size-9"
				onClick={() => downloadAsset(variant.src)}
			>
				<Download />
			</Button>
		</Card>
	);
}
