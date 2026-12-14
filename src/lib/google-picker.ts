"use client";

// Loads Google's file picker on demand and lets the user choose one spreadsheet.
// Picking a file is what grants this app access to it (drive.file scope).

type PickerDoc = { id: string; name: string };
type PickerData = { action: string; docs?: PickerDoc[] };
type Builder = {
	addView(view: unknown): Builder;
	setOAuthToken(token: string): Builder;
	setDeveloperKey(key: string): Builder;
	setAppId(id: string): Builder;
	setTitle(title: string): Builder;
	setCallback(cb: (data: PickerData) => void): Builder;
	build(): { setVisible(visible: boolean): void };
};
type PickerApi = {
	PickerBuilder: new () => Builder;
	DocsView: new (viewId: string) => { setMode(mode: string): unknown };
	ViewId: { SPREADSHEETS: string };
	DocsViewMode: { LIST: string };
	Action: { PICKED: string; CANCEL: string };
};
declare global {
	interface Window {
		gapi?: { load(name: string, opts: { callback: () => void; onerror: () => void }): void };
		google?: { picker?: PickerApi };
	}
}

let loading: Promise<PickerApi> | null = null;

function loadPicker(): Promise<PickerApi> {
	loading ??= new Promise<PickerApi>((resolve, reject) => {
		const fail = () => {
			loading = null;
			reject(new Error("Couldn't load Google Drive. Check your connection or ad blocker and try again."));
		};
		const ready = () => window.gapi!.load("picker", { callback: () => (window.google?.picker ? resolve(window.google.picker) : fail()), onerror: fail });
		if (window.gapi) return ready();
		const script = document.createElement("script");
		script.src = "https://apis.google.com/js/api.js";
		script.async = true;
		script.onload = ready;
		script.onerror = fail;
		document.head.appendChild(script);
	});
	return loading;
}

/** Opens the picker; resolves with the chosen spreadsheet, or null if the user closed it. */
export async function pickSpreadsheet(opts: { accessToken: string; pickerKey: string; appId: string }): Promise<PickerDoc | null> {
	const picker = await loadPicker();
	return new Promise((resolve) => {
		const view = new picker.DocsView(picker.ViewId.SPREADSHEETS);
		view.setMode(picker.DocsViewMode.LIST);
		new picker.PickerBuilder()
			.addView(view)
			.setOAuthToken(opts.accessToken)
			.setDeveloperKey(opts.pickerKey)
			.setAppId(opts.appId)
			.setTitle("Choose a sheet with email addresses")
			.setCallback((data) => {
				if (data.action === picker.Action.PICKED && data.docs?.[0]) resolve({ id: data.docs[0].id, name: data.docs[0].name });
				else if (data.action === picker.Action.CANCEL) resolve(null);
			})
			.build()
			.setVisible(true);
	});
}
