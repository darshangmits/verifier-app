"use client";

import { useSyncExternalStore } from "react";

const subscribe = () => () => {};

/** False during server render and hydration, true afterwards. */
export function useIsClient() {
	return useSyncExternalStore(subscribe, () => true, () => false);
}

/** Numbers with a fixed format so server and browser render the same text. */
export const num = (n: number) => n.toLocaleString("en-US");

/** A rough length of time: "under a minute", "25 min", "3 h 10 min". */
export function duration(minutes: number) {
	if (minutes < 1) return "under a minute";
	if (minutes < 60) return `${Math.round(minutes)} min`;
	// Past an hour, five-minute steps are as precise as an estimate can be.
	const total = Math.round(minutes / 5) * 5;
	const h = Math.floor(total / 60), m = total % 60;
	return `${h} h${m ? ` ${m} min` : ""}`;
}
