"use client";

import { useEffect, useRef, useState } from "react";
import { Input } from "@/components/ui/input";
import { useEditor } from "@/editor/use-editor";
import { useCommittedRef } from "@/hooks/use-committed-ref";

/** A name that is saved once, when the person leaves the field, presses Enter or closes the panel. An empty one changes nothing. */
export function NameField({ label, value, onRename, className }: { label: string; value: string; onRename: (name: string) => void; className?: string }) {
	const editor = useEditor();
	const [draft, setDraft] = useState<string | null>(null);
	const pending = useRef<string | null>(null);
	const session = useRef(editor.project.getSession());

	const commitName = useCommittedRef(() => {
		const name = pending.current?.trim();
		pending.current = null;
		if (name && name !== value && editor.project.getSession() === session.current) onRename(name);
	});
	useEffect(() => () => commitName.current(), [commitName]);

	return (
		<Input
			size="sm"
			className={className}
			aria-label={label}
			value={draft ?? value}
			onChange={(event) => {
				pending.current = event.currentTarget.value;
				setDraft(pending.current);
			}}
			onBlur={() => {
				commitName.current();
				setDraft(null);
			}}
			onKeyDown={(event) => {
				if (event.key === "Enter" && !event.nativeEvent.isComposing) event.currentTarget.blur();
			}}
		/>
	);
}
