/**
 * Printing and file delivery.
 *
 * The app never talks to a printer driver directly. On Android the pragmatic
 * path for thermal POS printers is RawBT, which exposes a `rawbt:` URL that
 * accepts a base64 ESC/POS payload and forwards it to Bluetooth, USB or a
 * network printer. In the browser we fall back to downloading the PDF and
 * letting the system print dialog handle it.
 */

export interface PrintableFile {
  bytes: Uint8Array;
  fileName: string;
  mime: string;
}

export function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunk = 0x8000;
  for (let index = 0; index < bytes.length; index += chunk) {
    binary += String.fromCharCode(...bytes.subarray(index, index + chunk));
  }
  return btoa(binary);
}

export function base64ToBytes(value: string): Uint8Array {
  const binary = atob(value);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index++) bytes[index] = binary.charCodeAt(index);
  return bytes;
}

export function isBrowser(): boolean {
  return typeof window !== 'undefined' && typeof document !== 'undefined';
}

export function isAndroid(): boolean {
  if (!isBrowser()) return false;
  return /Android/i.test(navigator.userAgent);
}

function toBlob(bytes: Uint8Array, mime: string): Blob {
  return new Blob([bytes as unknown as BlobPart], { type: mime });
}

/** Triggers a normal browser download. */
export function downloadFile(file: PrintableFile): void {
  if (!isBrowser()) throw new Error('La descarga solo está disponible en el navegador.');
  const url = URL.createObjectURL(toBlob(file.bytes, file.mime));
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = file.fileName;
  anchor.rel = 'noopener';
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  // Give the browser a moment to start the download before revoking.
  setTimeout(() => URL.revokeObjectURL(url), 30_000);
}

/** Opens the PDF in a new tab so the user can print or share it. */
export function openPdf(file: PrintableFile): void {
  if (!isBrowser()) throw new Error('La vista previa solo está disponible en el navegador.');
  const url = URL.createObjectURL(toBlob(file.bytes, file.mime || 'application/pdf'));
  const opened = window.open(url, '_blank', 'noopener,noreferrer');
  if (!opened) {
    // Pop-up blocked: fall back to a download so the action never dead-ends.
    downloadFile(file);
    return;
  }
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

/**
 * Sends raw ESC/POS bytes to RawBT.
 *
 * RawBT must be installed and configured on the device. If it is not, the URL
 * simply does nothing, so callers should offer the PDF download as well.
 */
export function printViaRawBt(bytes: Uint8Array): void {
  if (!isBrowser()) throw new Error('La impresión solo está disponible en el dispositivo.');
  const payload = bytesToBase64(bytes);
  window.location.href = `rawbt:${payload}`;
}

export async function shareFile(file: PrintableFile, title: string): Promise<boolean> {
  if (!isBrowser() || typeof navigator.share !== 'function') return false;
  const blob = toBlob(file.bytes, file.mime);
  const shared = new File([blob], file.fileName, { type: file.mime });
  const canShare = typeof navigator.canShare === 'function' ? navigator.canShare({ files: [shared] }) : true;
  if (!canShare) return false;
  await navigator.share({ files: [shared], title });
  return true;
}

/**
 * Chooses the best available delivery method for a PDF on the current
 * platform, without throwing when a capability is missing.
 */
export async function deliverPdf(file: PrintableFile, title: string): Promise<'shared' | 'opened' | 'downloaded'> {
  try {
    if (await shareFile(file, title)) return 'shared';
  } catch {
    // User cancelled the share sheet: fall through to the next option.
  }
  try {
    openPdf(file);
    return 'opened';
  } catch {
    downloadFile(file);
    return 'downloaded';
  }
}
