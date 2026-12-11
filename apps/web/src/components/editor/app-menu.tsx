"use client";

import { Settings } from "lucide-react";
import { useTheme } from "next-themes";
import { Button } from "@/components/ui/button";
import {
	DropdownMenu,
	DropdownMenuCheckboxItem,
	DropdownMenuContent,
	DropdownMenuItem,
	DropdownMenuRadioGroup,
	DropdownMenuRadioItem,
	DropdownMenuSeparator,
	DropdownMenuSub,
	DropdownMenuSubContent,
	DropdownMenuSubTrigger,
	DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { IconTooltip } from "@/components/ui/icon-tooltip";
import { EDITOR_STYLE_NAMES, EDITOR_STYLES, isEditorStyle } from "@/editor/editor-style";
import { usePanelStore } from "@/editor/panel-store";
import { useEditor } from "@/editor/use-editor";
import { useIsMobile } from "@/hooks/use-mobile";
import { useI18n } from "@/i18n/provider";
import { useProxyStore } from "@/services/proxies/client";

const THEMES = [
	{ value: "light", labelKey: "theme.light" },
	{ value: "dark", labelKey: "theme.dark" },
	{ value: "system", labelKey: "theme.system" },
] as const;

/**
 * The editor's own settings in one header menu: the editor style (not on a phone, which has one layout
 * of its own), the language, the theme and smooth scrubbing. They are this browser's, not the project's.
 */
export function AppMenu() {
	const { t, style, setStyle, locale, setLocale } = useI18n();
	const { theme, setTheme } = useTheme();
	const isPhone = useIsMobile();
	// Like the preview layout button, the style waits while an export runs: the preview would remount.
	const isExportRunning = useEditor((editor) => editor.renderer.isExportRunning());
	const label = t("appMenu.label");

	return (
		<DropdownMenu modal={false}>
			<IconTooltip label={label}>
				<DropdownMenuTrigger asChild>
					<Button variant="ghost" size="icon" className="size-8" data-app-menu aria-label={label}>
						<Settings className="size-4" />
					</Button>
				</DropdownMenuTrigger>
			</IconTooltip>
			<DropdownMenuContent data-app-menu align="end" className="w-60">
				{!isPhone && (
					<DropdownMenuSub>
						<DropdownMenuSubTrigger data-editor-style-switch>
							{t("editorStyle.label")}
							<span className="text-muted-foreground ml-auto pl-2 text-xs">{EDITOR_STYLE_NAMES[style]}</span>
						</DropdownMenuSubTrigger>
						<DropdownMenuSubContent data-editor-style-switch className="w-56">
							<DropdownMenuRadioGroup
								value={style}
								// The editor's panels follow the style (useStyleLayout), keeping the arrangement being left.
								onValueChange={(value) => {
									if (isEditorStyle(value) && value !== style) setStyle(value);
								}}
							>
								{EDITOR_STYLES.map((option) => (
									<DropdownMenuRadioItem key={option} value={option} disabled={isExportRunning}>
										{EDITOR_STYLE_NAMES[option]}
										{option === "bopcut" && (
											<span className="text-muted-foreground ml-auto text-xs">{t("editorStyle.default")}</span>
										)}
									</DropdownMenuRadioItem>
								))}
							</DropdownMenuRadioGroup>
							<DropdownMenuSeparator />
							<DropdownMenuItem
								disabled={isExportRunning}
								onSelect={() => usePanelStore.getState().resetStyleLayout()}
							>
								{t("editorStyle.resetLayout")}
							</DropdownMenuItem>
							{isExportRunning && (
								<p className="text-muted-foreground px-2 py-1.5 text-xs">{t("editor.changeLayoutAfterExport")}</p>
							)}
						</DropdownMenuSubContent>
					</DropdownMenuSub>
				)}
				<DropdownMenuSub>
					<DropdownMenuSubTrigger data-language-switch>
						{t("language.label")}
						<span className="text-muted-foreground ml-auto pl-2 text-xs">{t(locale === "en" ? "language.enShort" : "language.idShort")}</span>
					</DropdownMenuSubTrigger>
					<DropdownMenuSubContent data-language-switch>
						<DropdownMenuRadioGroup
							value={locale}
							onValueChange={(value) => {
								if ((value === "en" || value === "id") && value !== locale) setLocale(value);
							}}
						>
							<DropdownMenuRadioItem value="en" lang="en">{t("language.en")}</DropdownMenuRadioItem>
							<DropdownMenuRadioItem value="id" lang="id">{t("language.id")}</DropdownMenuRadioItem>
						</DropdownMenuRadioGroup>
					</DropdownMenuSubContent>
				</DropdownMenuSub>
				<DropdownMenuSub>
					<DropdownMenuSubTrigger data-theme-switch>
						{t("theme.label")}
						<span className="text-muted-foreground ml-auto pl-2 text-xs">{t(THEMES.find(({ value }) => value === theme)?.labelKey ?? "theme.system")}</span>
					</DropdownMenuSubTrigger>
					<DropdownMenuSubContent data-theme-switch>
						<DropdownMenuRadioGroup value={theme ?? "system"} onValueChange={setTheme}>
							{THEMES.map(({ value, labelKey }) => (
								<DropdownMenuRadioItem key={value} value={value}>{t(labelKey)}</DropdownMenuRadioItem>
							))}
						</DropdownMenuRadioGroup>
					</DropdownMenuSubContent>
				</DropdownMenuSub>
				<DropdownMenuSeparator />
				<ScrubbingItems />
			</DropdownMenuContent>
		</DropdownMenu>
	);
}

/** Smooth scrubbing (light copies of the media, made by the server's FFmpeg): on or off, and its copies. */
export function ScrubbingItems() {
	const { t } = useI18n();
	const { settings, update, save, clear } = useProxyStore();
	const enabled = settings.enabled ?? (update?.state === "ready" || update?.state === "preparing" ||
		update?.state === "empty" || update?.state === "disk" || update?.state === "readonly");
	const status = update?.state ?? "off";
	return (
		<>
			<DropdownMenuCheckboxItem
				data-scrubbing-toggle
				checked={enabled}
				// The menu stays open: what the switch did shows in the line below.
				onSelect={(event) => event.preventDefault()}
				onCheckedChange={(checked) => save({ ...settings, enabled: checked === true, retry: Date.now() })}
			>
				{t("proxies.title")}
			</DropdownMenuCheckboxItem>
			<p role="status" className="text-muted-foreground px-2 pb-1.5 pl-8 text-xs">
				{status === "preparing"
					? t("proxies.preparing", { done: update?.done ?? 0, total: update?.total ?? 0 })
					: t(`proxies.${status}`)}
				{update?.error && <span className="block break-words">{update.error}</span>}
			</p>
			<DropdownMenuSub>
				<DropdownMenuSubTrigger inset>{t("proxies.more")}</DropdownMenuSubTrigger>
				<DropdownMenuSubContent className="w-64">
					<DropdownMenuCheckboxItem
						checked={settings.software}
						onSelect={(event) => event.preventDefault()}
						onCheckedChange={(checked) => save({ ...settings, software: checked === true })}
					>
						{t("proxies.softwareEncoder")}
					</DropdownMenuCheckboxItem>
					{(status === "missing" || status === "failed" || status === "software") && (
						<DropdownMenuItem onSelect={() => save({ ...settings, enabled: true, retry: Date.now() })}>{t("common.retry")}</DropdownMenuItem>
					)}
					<DropdownMenuSeparator />
					<p className="text-muted-foreground px-2 py-1.5 text-xs">
						{t("proxies.diskUsage", { size: ((update?.bytes ?? 0) / 1_000_000).toFixed(1) })}
					</p>
					<DropdownMenuItem disabled={status === "readonly"} onSelect={() => { void clear().catch(() => {}); }}>
						{t("proxies.deleteAll")}
					</DropdownMenuItem>
				</DropdownMenuSubContent>
			</DropdownMenuSub>
		</>
	);
}
