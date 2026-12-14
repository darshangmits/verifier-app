"use client";

import { useSyncExternalStore } from "react";

export type Theme = "light" | "dark" | "system";

/** The saved choice; the script in the root layout reads the same key before first paint. */
function read(): Theme {
	try {
		const t = localStorage.getItem("theme");
		return t === "light" || t === "dark" ? t : "system";
	} catch {
		return "system";
	}
}

export function setTheme(theme: Theme) {
	try {
		if (theme === "system") localStorage.removeItem("theme");
		else localStorage.setItem("theme", theme);
	} catch {
		return; // Storage blocked (private mode, site data off): keep following the system.
	}
	window.dispatchEvent(new Event("theme:changed"));
}

function subscribe(onChange: () => void) {
	window.addEventListener("theme:changed", onChange);
	window.addEventListener("storage", onChange);
	return () => {
		window.removeEventListener("theme:changed", onChange);
		window.removeEventListener("storage", onChange);
	};
}

export function useTheme(): Theme {
	return useSyncExternalStore(subscribe, read, () => "system");
}
