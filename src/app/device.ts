/**
 * Device capabilities with graceful browser fallbacks.
 *
 * Capacitor plugins are imported lazily so the web build keeps working when
 * the native bridge is absent.
 */

export interface Coordinates {
  lat: number;
  lng: number;
  accuracy?: number;
}

export async function getCurrentPosition(): Promise<Coordinates> {
  try {
    const { Geolocation } = await import('@capacitor/geolocation');
    const permission = await Geolocation.checkPermissions();
    if (permission.location !== 'granted') {
      const requested = await Geolocation.requestPermissions();
      if (requested.location !== 'granted') throw new Error('Permiso de ubicación denegado.');
    }
    const position = await Geolocation.getCurrentPosition({ enableHighAccuracy: true, timeout: 15_000 });
    return {
      lat: position.coords.latitude,
      lng: position.coords.longitude,
      accuracy: position.coords.accuracy,
    };
  } catch (nativeError) {
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      throw nativeError instanceof Error ? nativeError : new Error('La ubicación no está disponible.');
    }
    return new Promise<Coordinates>((resolve, reject) => {
      navigator.geolocation.getCurrentPosition(
        (position) => resolve({ lat: position.coords.latitude, lng: position.coords.longitude, accuracy: position.coords.accuracy }),
        () => reject(new Error('No se pudo obtener la ubicación. Revise los permisos del dispositivo.')),
        { enableHighAccuracy: true, timeout: 15_000, maximumAge: 30_000 },
      );
    });
  }
}

export function mapLink(lat: number, lng: number): string {
  return `https://www.google.com/maps/search/?api=1&query=${lat.toFixed(6)},${lng.toFixed(6)}`;
}

/** Reads a File into bytes, refusing anything above `maxBytes`. */
export async function readFileBytes(file: File, maxBytes: number): Promise<Uint8Array> {
  if (file.size > maxBytes) throw new Error('El archivo supera el tamaño máximo permitido.');
  return new Uint8Array(await file.arrayBuffer());
}

export async function fileToDataUrl(file: File, maxBytes = 4_000_000): Promise<string> {
  if (file.size > maxBytes) throw new Error('La imagen supera el tamaño máximo permitido.');
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error('No se pudo leer la imagen.'));
    reader.readAsDataURL(file);
  });
}

export async function shareText(title: string, text: string): Promise<boolean> {
  try {
    const { Share } = await import('@capacitor/share');
    await Share.share({ title, text, dialogTitle: title });
    return true;
  } catch {
    if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
      await navigator.share({ title, text });
      return true;
    }
    return false;
  }
}
