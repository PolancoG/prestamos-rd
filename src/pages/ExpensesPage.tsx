import { useState, type FormEvent } from 'react';
import { useReadyApp } from '../app/AppProvider';
import { errorMessage } from '../app/services';
import { fileToDataUrl } from '../app/device';
import { todayLocalISO } from '../core/dates';
import { parseAmount } from '../core/money';
import { hasPermission } from '../core/rbac';
import { EXPENSE_CATEGORY_LABELS, expenseCategories } from '../core/validation';
import {
  Badge,
  Button,
  Card,
  EmptyState,
  ErrorBanner,
  Field,
  Input,
  Modal,
  Money,
  PageHeader,
  Select,
  Spinner,
  Textarea,
} from '../ui/components';
import { EXPENSE_STATUS_LABELS } from '../ui/labels';
import { useAsyncData } from '../ui/useAsyncData';

export function ExpensesPage() {
  const { services, actor } = useReadyApp();
  const [createOpen, setCreateOpen] = useState(false);
  const [voidTarget, setVoidTarget] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const state = useAsyncData(() => services.expenses.list({ limit: 100 }), []);
  const canVoid = hasPermission(actor.role, 'expenses.void');

  return (
    <div className="page">
      <PageHeader
        title="Gastos"
        subtitle="Salidas de caja del negocio"
        actions={
          hasPermission(actor.role, 'expenses.create') ? <Button onClick={() => setCreateOpen(true)}>Nuevo gasto</Button> : null
        }
      />

      {error ? <ErrorBanner message={error} onClose={() => setError(null)} /> : null}
      {state.error ? <ErrorBanner message={state.error} /> : null}

      {state.loading && !state.data ? (
        <Spinner />
      ) : state.data && state.data.rows.length === 0 ? (
        <EmptyState title="Sin gastos" message="Registre la primera salida de caja." />
      ) : (
        <div className="list card-list">
          {state.data?.rows.map((expense) => (
            <div key={expense.id} className="list-row">
              <div>
                <strong>
                  {expense.code} · {EXPENSE_CATEGORY_LABELS[expense.category as keyof typeof EXPENSE_CATEGORY_LABELS] ?? expense.category}
                </strong>
                <div className="muted small">
                  {expense.expenseDate} · {expense.description}
                </div>
                <Badge tone={expense.status === 'posted' ? 'success' : 'danger'}>
                  {EXPENSE_STATUS_LABELS[expense.status] ?? expense.status}
                </Badge>
              </div>
              <div className="right">
                <Money cents={expense.amountCents} />
                {canVoid && expense.status === 'posted' ? (
                  <Button size="sm" variant="ghost" onClick={() => setVoidTarget(expense.id)}>
                    Anular
                  </Button>
                ) : null}
              </div>
            </div>
          ))}
        </div>
      )}

      <ExpenseFormModal open={createOpen} onClose={() => setCreateOpen(false)} onSaved={() => void state.reload()} />
      <VoidExpenseModal
        expenseId={voidTarget}
        onClose={() => setVoidTarget(null)}
        onDone={() => {
          setVoidTarget(null);
          void state.reload();
        }}
        onError={setError}
      />
    </div>
  );
}

function ExpenseFormModal({ open, onClose, onSaved }: { open: boolean; onClose(): void; onSaved(): void }) {
  const { services } = useReadyApp();
  const [date, setDate] = useState(todayLocalISO());
  const [category, setCategory] = useState<(typeof expenseCategories)[number]>('transport');
  const [amount, setAmount] = useState('');
  const [description, setDescription] = useState('');
  const [receipt, setReceipt] = useState<string | undefined>();
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setError(null);
    const cents = parseAmount(amount);
    if (!cents) {
      setError('Ingrese un monto válido.');
      return;
    }
    setBusy(true);
    try {
      await services.expenses.create({ expenseDate: date, category, amountCents: cents, description, receiptDataUrl: receipt });
      setAmount('');
      setDescription('');
      setReceipt(undefined);
      onSaved();
      onClose();
    } catch (saveError) {
      setError(errorMessage(saveError));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal open={open} title="Nuevo gasto" onClose={onClose}>
      <form onSubmit={submit} className="stack">
        {error ? <ErrorBanner message={error} onClose={() => setError(null)} /> : null}
        <div className="grid grid-2">
          <Field label="Fecha">
            <Input type="date" value={date} max={todayLocalISO()} onChange={(event) => setDate(event.target.value)} required />
          </Field>
          <Field label="Categoría">
            <Select value={category} onChange={(event) => setCategory(event.target.value as typeof category)}>
              {expenseCategories.map((value) => (
                <option key={value} value={value}>
                  {EXPENSE_CATEGORY_LABELS[value]}
                </option>
              ))}
            </Select>
          </Field>
        </div>
        <Field label="Monto (RD$)">
          <Input value={amount} onChange={(event) => setAmount(event.target.value)} inputMode="decimal" required />
        </Field>
        <Field label="Descripción">
          <Textarea rows={2} value={description} onChange={(event) => setDescription(event.target.value)} required />
        </Field>
        <Field label="Comprobante (opcional)" hint="Imagen JPG, PNG o WEBP.">
          <Input
            type="file"
            accept="image/jpeg,image/png,image/webp"
            onChange={async (event) => {
              const file = event.target.files?.[0];
              if (!file) {
                setReceipt(undefined);
                return;
              }
              try {
                setReceipt(await fileToDataUrl(file));
              } catch (fileError) {
                setError(errorMessage(fileError));
              }
            }}
          />
        </Field>
        <Button type="submit" loading={busy}>
          Registrar gasto
        </Button>
        <p className="fineprint">El gasto se descuenta de la caja disponible.</p>
      </form>
    </Modal>
  );
}

function VoidExpenseModal({
  expenseId,
  onClose,
  onDone,
  onError,
}: {
  expenseId: string | null;
  onClose(): void;
  onDone(): void;
  onError(message: string): void;
}) {
  const { services } = useReadyApp();
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!expenseId) return;
    setBusy(true);
    try {
      await services.expenses.void(expenseId, reason);
      setReason('');
      onDone();
    } catch (voidError) {
      onError(errorMessage(voidError));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal open={expenseId !== null} title="Anular gasto" onClose={onClose}>
      <form onSubmit={submit} className="stack">
        <p className="muted small">La anulación devuelve el monto a la caja y conserva el historial.</p>
        <Field label="Motivo (mínimo 5 caracteres)">
          <Textarea rows={3} value={reason} onChange={(event) => setReason(event.target.value)} />
        </Field>
        <Button type="submit" variant="danger" loading={busy} disabled={reason.trim().length < 5}>
          Anular gasto
        </Button>
      </form>
    </Modal>
  );
}
