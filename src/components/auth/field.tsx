import { InlineError } from "@/components/app/feedback";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

export function Field({
	id,
	label,
	hint,
	...props
}: React.ComponentProps<typeof Input> & { id: string; label: string; hint?: React.ReactNode }) {
	return (
		<div className="grid gap-1.5">
			<div className="flex items-center justify-between">
				<Label htmlFor={id}>{label}</Label>
				{hint}
			</div>
			<Input id={id} name={id} className="h-10" {...props} />
		</div>
	);
}

export function FormError({ message }: { message: string | null }) {
	if (!message) return null;
	return <InlineError>{message}</InlineError>;
}
