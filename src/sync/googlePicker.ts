/**
 * Google Picker API integration for selecting an existing `valora.db`
 * or choosing a target Google Drive folder.
 */

const GAPI_SCRIPT_URL = 'https://apis.google.com/js/api.js';

export interface PickedDriveItem {
  id: string;
  name: string;
  mimeType: string;
  isFolder: boolean;
}

export interface PickDriveOptions {
  accessToken: string;
  apiKey?: string;
  clientId?: string;
  mode: 'file' | 'folder';
  title?: string;
}

export class GooglePickerError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'GooglePickerError';
  }
}

interface GooglePickerDocument {
  id?: string;
  name?: string;
  mimeType?: string;
}

interface GooglePickerResponse {
  action?: string;
  docs?: GooglePickerDocument[];
}

interface PickerDocsView {
  setIncludeFolders: (include: boolean) => PickerDocsView;
  setSelectFolderEnabled: (enable: boolean) => PickerDocsView;
  setMimeTypes: (mimeTypes: string) => PickerDocsView;
}

interface PickerBuilder {
  addView: (view: unknown) => PickerBuilder;
  setOAuthToken: (token: string) => PickerBuilder;
  setDeveloperKey: (key: string) => PickerBuilder;
  setAppId: (appId: string) => PickerBuilder;
  setTitle: (title: string) => PickerBuilder;
  setCallback: (cb: (data: GooglePickerResponse) => void) => PickerBuilder;
  build: () => { setVisible: (visible: boolean) => void };
}

interface GooglePickerNamespace {
  Action: {
    PICKED: string;
    CANCEL: string;
  };
  ViewId: {
    DOCS: string;
    FOLDERS: string;
  };
  DocsView: new (viewId?: string) => PickerDocsView;
  PickerBuilder: new () => PickerBuilder;
}

interface WindowWithGooglePicker {
  gapi?: {
    load: (api: string, callback: () => void) => void;
  };
  google?: {
    picker?: GooglePickerNamespace;
  };
}

function getWindowWithPicker(): WindowWithGooglePicker {
  return window as unknown as WindowWithGooglePicker;
}

let pickerLoadPromise: Promise<void> | null = null;

export async function loadGooglePickerApi(): Promise<void> {
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    throw new GooglePickerError('Google Picker requires a browser environment');
  }

  const win = getWindowWithPicker();
  if (win.google?.picker) {
    return;
  }

  if (pickerLoadPromise) {
    return pickerLoadPromise;
  }

  pickerLoadPromise = new Promise<void>((resolve, reject) => {
    const onGapiReady = () => {
      const w = getWindowWithPicker();
      if (!w.gapi?.load) {
        pickerLoadPromise = null;
        reject(new GooglePickerError('Google API loader (gapi) is unavailable'));
        return;
      }
      w.gapi.load('picker', () => {
        if (getWindowWithPicker().google?.picker) {
          resolve();
        } else {
          pickerLoadPromise = null;
          reject(new GooglePickerError('Google Picker API failed to initialize'));
        }
      });
    };

    if (win.gapi?.load) {
      onGapiReady();
      return;
    }

    const existing = document.querySelector<HTMLScriptElement>(
      `script[src="${GAPI_SCRIPT_URL}"]`,
    );
    if (existing) {
      if (existing.dataset?.valoraLoadFailed === '1') {
        existing.remove?.();
      } else {
        existing.addEventListener('load', onGapiReady, { once: true });
        existing.addEventListener(
          'error',
          () => {
            if (existing.dataset) existing.dataset.valoraLoadFailed = '1';
            existing.remove?.();
            pickerLoadPromise = null;
            reject(new GooglePickerError('Failed to load Google API script'));
          },
          { once: true },
        );
        return;
      }
    }

    const script = document.createElement('script');
    script.src = GAPI_SCRIPT_URL;
    script.async = true;
    script.defer = true;
    script.onload = onGapiReady;
    script.onerror = () => {
      if (script.dataset) script.dataset.valoraLoadFailed = '1';
      script.remove?.();
      pickerLoadPromise = null;
      reject(new GooglePickerError('Failed to load Google API script'));
    };
    document.head.appendChild(script);
  });

  return pickerLoadPromise;
}

export async function openDrivePicker(
  options: PickDriveOptions,
): Promise<PickedDriveItem | null> {
  if (!options.accessToken) {
    throw new GooglePickerError('Access token is required to open Google Picker');
  }

  await loadGooglePickerApi();

  const pickerNs = getWindowWithPicker().google?.picker;
  if (!pickerNs) {
    throw new GooglePickerError('Google Picker API is not available');
  }

  return new Promise<PickedDriveItem | null>((resolve) => {
    const view =
      options.mode === 'folder'
        ? new pickerNs.DocsView(pickerNs.ViewId.FOLDERS)
            .setIncludeFolders(true)
            .setSelectFolderEnabled(true)
            .setMimeTypes('application/vnd.google-apps.folder')
        : new pickerNs.DocsView(pickerNs.ViewId.DOCS)
            .setIncludeFolders(true)
            .setSelectFolderEnabled(false);

    const appId = options.clientId?.trim().split('-')[0];
    const builder = new pickerNs.PickerBuilder()
      .addView(view)
      .setOAuthToken(options.accessToken)
      .setTitle(
        options.title ??
          (options.mode === 'folder'
            ? 'Select Valora Backup Folder'
            : 'Select valora.db in Google Drive'),
      );
    if (appId && /^\d+$/.test(appId)) {
      builder.setAppId(appId);
    }
    builder.setCallback((data: GooglePickerResponse) => {
        if (data.action === pickerNs.Action.PICKED && data.docs && data.docs.length > 0) {
          const doc = data.docs[0];
          const mimeType = doc.mimeType ?? 'application/octet-stream';
          resolve({
            id: doc.id ?? '',
            name: doc.name ?? (options.mode === 'folder' ? 'Valora' : 'valora.db'),
            mimeType,
            isFolder: mimeType === 'application/vnd.google-apps.folder',
          });
        } else if (data.action === pickerNs.Action.CANCEL) {
          resolve(null);
        }
      });

    if (options.apiKey) {
      builder.setDeveloperKey(options.apiKey);
    }

    const picker = builder.build();
    picker.setVisible(true);
  });
}
