"use client";

import { useI18n } from "@/i18n/provider";
import { type RefObject, useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import {
	type KeyboardShortcut,
	useKeyboardShortcutsHelp,
} from "@/actions/use-keyboard-shortcuts-help";
import { useKeybindingsStore } from "@/actions/keybindings-store";
import { Button } from "@/components/ui/button";
import {
	Dialog,
	DialogBody,
	DialogContent,
	DialogFooter,
	DialogHeader,
	DialogTitle,
} from "@/components/ui/dialog";

export function ShortcutsDialog({
	isOpen,
	onOpenChange,
	returnFocusTo,
}: {
	isOpen: boolean;
	/** Where keyboard focus goes when the dialog closes. */
	returnFocusTo?: RefObject<HTMLElement | null>;
	onOpenChange: (open: boolean) => void;
}) {
	const { t } = useI18n();
	const [recordingShortcut, setRecordingShortcut] =
		useState<KeyboardShortcut | null>(null);

	// One selector per field: the whole store would re-render the dialog on every change to it (an overlay opening, a project loading).
	const updateKeybinding = useKeybindingsStore((state) => state.updateKeybinding);
	const removeKeybinding = useKeybindingsStore((state) => state.removeKeybinding);
	const getKeybindingString = useKeybindingsStore((state) => state.getKeybindingString);
	const validateKeybinding = useKeybindingsStore((state) => state.validateKeybinding);
	const getKeybindingsForAction = useKeybindingsStore((state) => state.getKeybindingsForAction);
	const setIsRecording = useKeybindingsStore((state) => state.setIsRecording);
	const resetToDefaults = useKeybindingsStore((state) => state.resetToDefaults);
	const isRecording = useKeybindingsStore((state) => state.isRecording);

	const { shortcuts } = useKeyboardShortcutsHelp();

	const categories = Array.from(new Set(shortcuts.map((s) => s.category)));

	useEffect(() => {
		if (!isRecording || !recordingShortcut) return;

		const handleKeyDown = (e: KeyboardEvent) => {
			e.preventDefault();
			e.stopPropagation();

			const keyString = getKeybindingString(e);
			if (keyString) {
				const conflict = validateKeybinding({
					key: keyString,
					action: recordingShortcut.action,
				});
				if (conflict) {
					toast.error(
						t("shortcuts.conflict", {
							key: keyString,
							action: t(`shortcuts.action.${conflict.existingAction}`),
						}),
					);
					// Recording ends here too: while it is on, every editor shortcut is ignored.
					setRecordingShortcut(null);
					setIsRecording(false);
					return;
				}

				const oldKeys = getKeybindingsForAction(recordingShortcut.action);
				for (const key of oldKeys) {
					removeKeybinding(key);
				}

				updateKeybinding({
					key: keyString,
					action: recordingShortcut.action,
				});

				setIsRecording(false);
				setRecordingShortcut(null);
			}
		};

		const handleClickOutside = () => {
			setRecordingShortcut(null);
			setIsRecording(false);
		};

		document.addEventListener("keydown", handleKeyDown);
		document.addEventListener("click", handleClickOutside);

		return () => {
			document.removeEventListener("keydown", handleKeyDown);
			document.removeEventListener("click", handleClickOutside);
		};
	}, [
		recordingShortcut,
		getKeybindingString,
		updateKeybinding,
		removeKeybinding,
		validateKeybinding,
		getKeybindingsForAction,
		setIsRecording,
		isRecording,
		t,
	]);

	const handleStartRecording = (shortcut: KeyboardShortcut) => {
		setRecordingShortcut(shortcut);
		setIsRecording(true);
	};

	// Closing or leaving the dialog never leaves the editor's shortcuts switched off.
	const stopRecording = useCallback(() => {
		setRecordingShortcut(null);
		setIsRecording(false);
	}, [setIsRecording]);
	useEffect(() => stopRecording, [stopRecording]);

	return (
		<Dialog
			open={isOpen}
			onOpenChange={(open) => {
				if (!open) stopRecording();
				onOpenChange(open);
			}}
		>
			<DialogContent
				className="flex max-h-[80dvh] max-w-2xl flex-col p-0"
				onCloseAutoFocus={(event) => {
					event.preventDefault();
					returnFocusTo?.current?.focus();
				}}
			>
				<DialogHeader>
					<DialogTitle>{t("shortcuts.title")}</DialogTitle>
				</DialogHeader>

				<DialogBody className="scrollbar-thin grow overflow-y-auto">
					<div className="flex flex-col gap-6">
						{categories.map((category) => (
							<div key={category} className="flex flex-col gap-1">
								<h3 className="text-muted-foreground text-xs font-medium tracking-wide uppercase">
									{t(`shortcuts.category.${category}`)}
								</h3>
								<div className="flex flex-col gap-1">
									{shortcuts
										.filter((shortcut) => shortcut.category === category)
										.map((shortcut) => (
											<ShortcutItem
												key={shortcut.action}
												shortcut={shortcut}
												isRecording={
													shortcut.action === recordingShortcut?.action
												}
												onStartRecording={() => handleStartRecording(shortcut)}
											/>
										))}
								</div>
							</div>
						))}
						<div className="flex flex-col gap-1">
							<h3 className="text-muted-foreground text-xs font-medium tracking-wide uppercase">{t("multicam.clip")}</h3>
							{/* These work only while the angles are open, and stay as they are: a number is one of up to nine cameras. */}
							{([[["1–9"], "multicam.keyCut"], [["Alt", "1–9"], "multicam.keyWhole"]] as const).map(([keys, label]) => (
								<div key={label} className="flex items-center justify-between gap-3 text-sm" data-fixed-keys="">
									<span>{t(label)}</span>
									<span className="flex items-center gap-1">
										{keys.map((key) => <kbd key={key} className="bg-muted rounded-sm border px-2 py-0.5 font-sans text-xs whitespace-nowrap">{key}</kbd>)}
									</span>
								</div>
							))}
						</div>
					</div>
				</DialogBody>
				<DialogFooter>
					<Button variant="destructive" onClick={resetToDefaults}>
						{t("common.resetToDefault")}
					</Button>
				</DialogFooter>
			</DialogContent>
		</Dialog>
	);
}

function ShortcutItem({
	shortcut,
	isRecording,
	onStartRecording,
}: {
	shortcut: KeyboardShortcut;
	isRecording: boolean;
	onStartRecording: (params: { shortcut: KeyboardShortcut }) => void;
}) {
	const { t } = useI18n();
	const displayKeys = shortcut.keys.filter((key: string) => {
		if (
			key.includes("Cmd") &&
			shortcut.keys.includes(key.replace("Cmd", "Ctrl"))
		)
			return false;

		return true;
	});

	return (
		<div className="flex items-center justify-between">
			<div className="flex items-center gap-3">
				{shortcut.icon && (
					<div className="text-muted-foreground">{shortcut.icon}</div>
				)}
				<span className="text-sm">{shortcut.description}</span>
			</div>
			<div className="flex items-center gap-2">
				{displayKeys.length === 0 && (
					<EditableShortcutKey
						isRecording={isRecording}
						onStartRecording={() => onStartRecording({ shortcut })}
						className="text-muted-foreground"
					>
						{t("shortcuts.notSet")}
					</EditableShortcutKey>
				)}
				{displayKeys.map((key: string, index: number) => (
					<div key={key} className="flex items-center gap-2">
						<div className="flex items-center gap-1">
							{key.split("+").map((keyPart: string, partIndex: number) => {
								const keyId = `${shortcut.id}-${index}-${partIndex}`;
								return (
									<EditableShortcutKey
										key={keyId}
										isRecording={isRecording}
										onStartRecording={() => onStartRecording({ shortcut })}
									>
										{keyPart}
									</EditableShortcutKey>
								);
							})}
						</div>
						{index < displayKeys.length - 1 && (
							<span className="text-muted-foreground text-xs">{t("shortcuts.or")}</span>
						)}
					</div>
				))}
			</div>
		</div>
	);
}

function EditableShortcutKey({
	children,
	isRecording,
	onStartRecording,
	className,
}: {
	children: React.ReactNode;
	isRecording: boolean;
	onStartRecording: () => void;
	className?: string;
}) {
	const { t } = useI18n();
	const handleClick = (e: React.MouseEvent) => {
		e.preventDefault();
		e.stopPropagation();
		onStartRecording();
	};

	return (
		<Button
			variant="outline"
			size="sm"
			className={className}
			onClick={handleClick}
			title={
				t(isRecording ? "shortcuts.pressKeys" : "shortcuts.edit")
			}
		>
			{children}
		</Button>
	);
}
