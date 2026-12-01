import type { AppSettings } from './settings';
import { DEFAULT_SETTINGS, parseSettings } from './settings';
import type { SqlDriver } from '../data/driver';

export interface SettingsDeps {
  driver: SqlDriver;
}

export const SETTINGS_KEY = 'business';

export async function loadSettings(driver: SqlDriver): Promise<AppSettings> {
  const row = await driver.get<{ value: string }>('SELECT value FROM settings WHERE key = ?', [SETTINGS_KEY]);
  if (!row) return { ...DEFAULT_SETTINGS };
  return parseSettings(row.value);
}

export async function writeSettings(driver: SqlDriver, settings: AppSettings): Promise<void> {
  await driver.run(
    'INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value',
    [SETTINGS_KEY, JSON.stringify(settings)],
  );
}
