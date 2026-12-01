import { ValidationError } from '../core/errors';
import { settingsInputSchema, validateOrThrow, type SettingsInput } from '../core/validation';
import { BaseService, type ServiceDeps } from './base';
import { loadSettings, writeSettings } from './settings-store';
import type { AppSettings } from './settings';

export class SettingsService extends BaseService {
  constructor(deps: ServiceDeps) {
    super(deps);
  }

  async get(): Promise<AppSettings> {
    this.actor('settings.view');
    return loadSettings(this.driver);
  }

  async update(input: SettingsInput): Promise<AppSettings> {
    const actor = this.actor('settings.manage');
    const settings = validateOrThrow(settingsInputSchema, input, 'Configuración');
    if (!settings.businessName) throw new ValidationError('El nombre del negocio es requerido.');
    await this.driver.transaction(async (tx) => {
      await writeSettings(tx, settings as AppSettings);
      await this.audit(tx, 'settings.update', 'settings', 'business', {
        changed: Object.keys(settings),
        by: actor.userId,
      });
    });
    return settings as AppSettings;
  }
}
