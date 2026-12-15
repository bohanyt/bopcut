"use client";

import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Slider } from "@/components/ui/slider";

/** A number with a slider beside its field: drag for a feel, type for an exact value. */
export function SliderField({ id, label, min, max, step, value, shown, placeholder, onChange }: {
	id: string; label: string; min: number; max: number; step: number;
	/** The field's text; empty for an automatic value. */
	value: string;
	/** Where the thumb sits: the number, or the automatic value when the field is empty. */
	shown: number;
	placeholder?: string;
	onChange: (text: string) => void;
}) {
	const decimals = step < 0.1 ? 2 : step < 1 ? 1 : 0;
	return (
		<div className="flex flex-col gap-1.5">
			<Label htmlFor={id}>{label}</Label>
			<div className="flex items-center gap-3">
				<Slider
					aria-label={label}
					min={min}
					max={max}
					step={step}
					value={[Math.max(min, Math.min(max, Number.isFinite(shown) ? shown : min))]}
					onValueChange={([next]) => onChange(next.toFixed(decimals))}
				/>
				<Input id={id} className="w-20 shrink-0" type="number" inputMode="decimal" step={step} placeholder={placeholder} value={value} onChange={(event) => onChange(event.target.value)} />
			</div>
		</div>
	);
}
