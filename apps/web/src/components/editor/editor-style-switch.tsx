"use client";

import { PanelsTopLeft } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
	DropdownMenu,
	DropdownMenuContent,
	DropdownMenuItem,
	DropdownMenuLabel,
	DropdownMenuRadioGroup,
	DropdownMenuRadioItem,
	DropdownMenuSeparator,
	DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { chooseEditorStyle, EDITOR_STYLE_NAMES, EDITOR_STYLES, isEditorStyle } from "@/editor/editor-style";
import { usePanelStore } from "@/editor/panel-store";
import { useEditor } from "@/editor/use-editor";
import { useIsMobile } from "@/hooks/use-mobile";
import { useI18n } from "@/i18n/provider";

/**
 * The editor laid out like another editor the person knows. Not on a phone, which has one layout of
 * its own. Like the preview layout button, it waits while an export runs: the preview would remount.
 */
export function EditorStyleSwitch() {
	const { t, style, setStyle } = useI18n();
	const isPhone = useIsMobile();
	const isExportRunning = useEditor((editor) => editor.renderer.isExportRunning());
	if (isPhone) return null;
	const name = EDITOR_STYLE_NAMES[style];

	return (
		<DropdownMenu modal={false}>
			<DropdownMenuTrigger asChild>
				<Button
					variant="ghost"
					size="sm"
					data-editor-style-switch
					aria-label={t("editorStyle.button", { name })}
					title={t("editorStyle.button", { name })}
				>
					<PanelsTopLeft className="size-4" />
					<span className="hidden lg:inline">{name}</span>
				</Button>
			</DropdownMenuTrigger>
			<DropdownMenuContent data-editor-style-switch align="end" className="w-56">
				<DropdownMenuLabel>{t("editorStyle.label")}</DropdownMenuLabel>
				<DropdownMenuRadioGroup
					value={style}
					onValueChange={(value) => {
						if (!isEditorStyle(value)) return;
						const { switchStyleLayout } = usePanelStore.getState();
						chooseEditorStyle({ from: style, to: value, setStyle, switchStyleLayout });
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
					onSelect={() => usePanelStore.getState().resetStyleLayout(style)}
				>
					{t("editorStyle.resetLayout")}
				</DropdownMenuItem>
				{isExportRunning && (
					<p className="text-muted-foreground px-2 py-1.5 text-xs">{t("editor.changeLayoutAfterExport")}</p>
				)}
			</DropdownMenuContent>
		</DropdownMenu>
	);
}
