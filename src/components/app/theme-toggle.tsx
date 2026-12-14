"use client";

import { Monitor, Moon, Sun } from "lucide-react";
import { Button } from "@/components/ui/button";
import { type Theme, setTheme, useTheme } from "@/lib/theme";

const NEXT: Record<Theme, Theme> = { system: "light", light: "dark", dark: "system" };
const LABEL: Record<Theme, string> = { system: "Same as device", light: "Light", dark: "Dark" };
const ICON = { system: Monitor, light: Sun, dark: Moon };

/** One button that cycles light → dark → device, for pages without the account menu. */
export function ThemeToggle({ className }: { className?: string }) {
	const theme = useTheme();
	const Icon = ICON[theme];
	return (
		<Button
			variant="ghost"
			size="icon"
			className={className}
			onClick={() => setTheme(NEXT[theme])}
			aria-label={`Theme: ${LABEL[theme]}. Switch to ${LABEL[NEXT[theme]].toLowerCase()}`}
			title={`Theme: ${LABEL[theme]}`}
		>
			<Icon />
		</Button>
	);
}
