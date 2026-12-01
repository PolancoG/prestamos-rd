import { useState, type FormEvent } from 'react';
import { useReadyApp } from '../app/AppProvider';
import { errorMessage } from '../app/services';
import { bpsToPercent, parseAmount, percentToBps } from '../core/money';
import type { AllocationBucket } from '../core/allocation';
import { Button, Card, ErrorBanner, Field, Input, PageHeader, Select, SuccessBanner, Textarea } from '../ui/components';

const ALLOCATION_PRESETS: { label: string; order: AllocationBucket[] }[] = [
  { label: 'Mora → Interés → Cargo → Capital', order: ['mora', 'interest', 'fee', 'principal'] },
  { label: 'Interés → Mora → Cargo → Capital', order: ['interest', 'mora', 'fee', 'principal'] },
  { label: 'Capital → Interés → Mora → Cargo', order: ['principal', 'interest', 'mora', 'fee'] },
];

export function SettingsPage() {
  const { services, settings, refreshSettings, actor } = useReadyApp();
  const [businessName, setBusinessName] = useState(settings.businessName);
  const [rnc, setRnc] = useState(settings.rnc);
  const [address, setAddress] = useState(settings.address);
  const [phone, setPhone] = useState(settings.phone);
  const [email, setEmail] = useState(settings.email);
  const [currency, setCurrency] = useState(settings.currency);
  const [locale, setLocale] = useState(settings.locale);
  const [requireSignature, setRequireSignature] = useState(settings.requireSignature);
  const [requireIdVerification, setRequireIdVerification] = useState(settings.requireIdVerification);
  const [moraRate, setMoraRate] = useState(String(bpsToPercent(settings.defaultMoraDailyRateBps)));
  const [moraGrace, setMoraGrace] = useState(String(settings.defaultMoraGraceDays));
  const [moraCap, setMoraCap] = useState(String(bpsToPercent(settings.defaultMoraCapBps)));
  const [lateFee, setLateFee] = useState(String(settings.defaultLateFeeCents / 100));
  const [receiptFooter, setReceiptFooter] = useState(settings.receiptFooter);
  const [contractClauses, setContractClauses] = useState(settings.contractClauses);
  const [allocationOrder, setAllocationOrder] = useState<AllocationBucket[]>(settings.allocationOrder);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [busy, setBusy] = useState(false);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setError(null);
    setSaved(false);
    setBusy(true);
    try {
      await services.settings.update({
        businessName,
        rnc,
        address,
        phone,
        email,
        currency,
        locale,
        requireSignature,
        requireIdVerification,
        defaultMoraDailyRateBps: percentToBps(Number(moraRate)),
        defaultMoraGraceDays: Number(moraGrace) || 0,
        defaultMoraCapBps: percentToBps(Number(moraCap)),
        defaultLateFeeCents: parseAmount(lateFee || '0') ?? 0,
        receiptFooter,
        contractClauses,
        allocationOrder,
      });
      await refreshSettings();
      setSaved(true);
    } catch (saveError) {
      setError(errorMessage(saveError));
    } finally {
      setBusy(false);
    }
  }

  const canManage = actor.role === 'admin';

  return (
    <div className="page">
      <PageHeader title="Configuración" subtitle="Datos del negocio, seguridad y valores por defecto" />
      {error ? <ErrorBanner message={error} onClose={() => setError(null)} /> : null}
      {saved ? <SuccessBanner message="Configuración guardada." /> : null}

      <form onSubmit={submit} className="grid grid-2 form-grid">
        <Card className="stack">
          <h2>Negocio</h2>
          <Field label="Nombre del negocio">
            <Input value={businessName} onChange={(event) => setBusinessName(event.target.value)} required />
          </Field>
          <div className="grid grid-2">
            <Field label="RNC">
              <Input value={rnc} onChange={(event) => setRnc(event.target.value)} />
            </Field>
            <Field label="Teléfono">
              <Input value={phone} onChange={(event) => setPhone(event.target.value)} />
            </Field>
          </div>
          <Field label="Dirección">
            <Input value={address} onChange={(event) => setAddress(event.target.value)} />
          </Field>
          <Field label="Correo">
            <Input type="email" value={email} onChange={(event) => setEmail(event.target.value)} />
          </Field>
          <div className="grid grid-2">
            <Field label="Moneda">
              <Select value={currency} onChange={(event) => setCurrency(event.target.value as typeof currency)}>
                <option value="DOP">Peso dominicano (DOP)</option>
                <option value="USD">Dólar (USD)</option>
              </Select>
            </Field>
            <Field label="Formato regional">
              <Select value={locale} onChange={(event) => setLocale(event.target.value as typeof locale)}>
                <option value="es-DO">República Dominicana</option>
                <option value="es-MX">México</option>
                <option value="es-CO">Colombia</option>
              </Select>
            </Field>
          </div>
          <Field label="Pie de recibo">
            <Textarea rows={2} value={receiptFooter} onChange={(event) => setReceiptFooter(event.target.value)} />
          </Field>
        </Card>

        <Card className="stack">
          <h2>Seguridad y mora</h2>
          <label className="checkbox">
            <input type="checkbox" checked={requireSignature} onChange={(event) => setRequireSignature(event.target.checked)} />
            Exigir firma del cliente en cada cobro
          </label>
          <label className="checkbox">
            <input
              type="checkbox"
              checked={requireIdVerification}
              onChange={(event) => setRequireIdVerification(event.target.checked)}
            />
            Exigir identidad verificada para desembolsar
          </label>
          <div className="grid grid-2">
            <Field label="Mora diaria por defecto (%)">
              <Input value={moraRate} onChange={(event) => setMoraRate(event.target.value)} inputMode="decimal" />
            </Field>
            <Field label="Días de gracia">
              <Input value={moraGrace} onChange={(event) => setMoraGrace(event.target.value)} inputMode="numeric" />
            </Field>
          </div>
          <div className="grid grid-2">
            <Field label="Tope de mora (% de la cuota)" hint="0 = sin tope">
              <Input value={moraCap} onChange={(event) => setMoraCap(event.target.value)} inputMode="decimal" />
            </Field>
            <Field label="Cargo por atraso (RD$)">
              <Input value={lateFee} onChange={(event) => setLateFee(event.target.value)} inputMode="decimal" />
            </Field>
          </div>
          <Field label="Orden de aplicación de pagos">
            <Select
              value={allocationOrder.join('|')}
              onChange={(event) => {
                const preset = ALLOCATION_PRESETS.find((item) => item.order.join('|') === event.target.value);
                if (preset) setAllocationOrder(preset.order);
              }}
            >
              {ALLOCATION_PRESETS.map((preset) => (
                <option key={preset.order.join('|')} value={preset.order.join('|')}>
                  {preset.label}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Cláusulas adicionales del contrato">
            <Textarea rows={5} value={contractClauses} onChange={(event) => setContractClauses(event.target.value)} />
          </Field>
        </Card>

        <div className="span-2">
          <Button type="submit" size="lg" loading={busy} disabled={!canManage}>
            Guardar configuración
          </Button>
          {!canManage ? <p className="fineprint">Solo el administrador puede modificar la configuración.</p> : null}
        </div>
      </form>
    </div>
  );
}
