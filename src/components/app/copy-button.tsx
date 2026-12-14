"use client";

import { Check, Copy } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

/** Copies text to the clipboard and briefly shows a tick. */
export async function copyText(text: string, done?: string) {
	try {
		await navigator.clipboard.writeText(text);
		if (done) toast.success(done);
		return true;
	} catch {
		toast.error("Your browser blocked copying. Select the text and copy it instead.");
		return false;
	}
}

export function CopyButton({ text, label = "Copy", className }: { text: string; label?: string; className?: string }) {
	const [copied, setCopied] = useState(false);
	return (
		<Button
			type="button"
			variant="ghost"
			size="icon-xs"
			className={cn("text-muted-foreground hover:text-foreground", className)}
			aria-label={label}
			title={label}
			onClick={async (e) => {
				e.stopPropagation(); // rows open their details on click
				if (await copyText(text)) {
					setCopied(true);
					setTimeout(() => setCopied(false), 1500);
				}
			}}
		>
			{copied ? <Check /> : <Copy />}
		</Button>
	);
}
