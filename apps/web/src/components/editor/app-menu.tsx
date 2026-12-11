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
import { switchLanguage } from "@/i18n/language-switch";
import { useProxyStore } from "@/services/proxies/client";
import type { ProxyUpdate } from "@/services/proxies/mapping";

const THEMES = [
	{ value: "light", labelKey: "theme.light" },
	{ value: "dark", labelKey: "theme.dark" },
	{ value: "system", labelKey: "theme.system" },
] as const;

/** The label of the theme in use; next-themes starts without one, which means the device's. */
export function themeLabelKey(theme: string | undefined) {
	return THEMES.find(({ value }) => value === theme)?.labelKey ?? "theme.system";
}

/**
 * What the smooth scrubbing part of the menu offers for a state: Retry where it stopped on its own
 * (or no hardware encoder was found), and Allow software encoding next to it where that is the reason,
 * so a stop never shows without something to press. Elsewhere that choice waits in the submenu.
 */
export function scrubbingActions(state: ProxyUpdate["state"] | undefined) {
	return {
		retry: state === "missing" || state === "failed" || state === "software",
		softwareOnTop: state === "software",
	};
}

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
						<DropdownMenuSubContent data-app-menu data-editor-style-switch className="w-56">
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
					<DropdownMenuSubContent data-app-menu data-language-switch>
						<DropdownMenuRadioGroup
							value={locale}
							onValueChange={(value) => {
								void switchLanguage(value, { locale, setLocale });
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
						<span className="text-muted-foreground ml-auto pl-2 text-xs">{t(themeLabelKey(theme))}</span>
					</DropdownMenuSubTrigger>
					<DropdownMenuSubContent data-app-menu data-theme-switch>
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
function ScrubbingItems() {
	const { t } = useI18n();
	const { settings, update, save, clear } = useProxyStore();
	const enabled = settings.enabled ?? (update?.state === "ready" || update?.state === "preparing" ||
		update?.state === "empty" || update?.state === "disk" || update?.state === "readonly");
	const status = update?.state ?? "off";
	const actions = scrubbingActions(update?.state);
	const software = (
		<DropdownMenuCheckboxItem
			checked={settings.software}
			onSelect={(event) => event.preventDefault()}
			onCheckedChange={(checked) => save({ ...settings, software: checked === true })}
		>
			{t("proxies.softwareEncoder")}
		</DropdownMenuCheckboxItem>
	);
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
			<p className="text-muted-foreground px-2 pb-1.5 pl-8 text-xs">
				{status === "preparing"
					? t("proxies.preparing", { done: update?.done ?? 0, total: update?.total ?? 0 })
					: t(`proxies.${status}`)}
				{update?.error && <span className="block break-words">{update.error}</span>}
			</p>
			{actions.softwareOnTop && software}
			{actions.retry && (
				<DropdownMenuItem inset onSelect={() => save({ ...settings, enabled: true, retry: Date.now() })}>{t("common.retry")}</DropdownMenuItem>
			)}
			<DropdownMenuSub>
				<DropdownMenuSubTrigger inset>{t("proxies.more")}</DropdownMenuSubTrigger>
				<DropdownMenuSubContent data-app-menu className="w-64">
					{!actions.softwareOnTop && software}
					{!actions.softwareOnTop && <DropdownMenuSeparator />}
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
