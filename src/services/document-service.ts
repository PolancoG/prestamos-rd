import { sha256Hex } from '../core/crypto';
import { buildReceiptEscPos, buildReceiptText, RECEIPT_WIDTHS } from '../core/escpos';
import { buildContractPdf } from '../documents/contract';
import { buildReceiptModel, buildReceiptPdf } from '../documents/receipt';
import { BaseService, type ServiceDeps } from './base';
import { ClientService } from './client-service';
import { LoanService } from './loan-service';
import { PaymentService } from './payment-service';
import { loadSettings } from './settings-store';

export interface ContractDocument {
  bytes: Uint8Array;
  fileName: string;
  contractNumber: string;
  hash: string;
}

export interface ReceiptDocument {
  bytes: Uint8Array;
  escpos: Uint8Array;
  text: string;
  fileName: string;
  model: ReturnType<typeof buildReceiptModel>;
}

/**
 * Generates the two printable documents. The contract hash is stored on the
 * loan so a later edit of the PDF can be detected; receipts are immutable
 * because they are derived from the posted payment row.
 */
export class DocumentService extends BaseService {
  private readonly loans: LoanService;
  private readonly clients: ClientService;
  private readonly payments: PaymentService;

  constructor(deps: ServiceDeps) {
    super(deps);
    this.loans = new LoanService(deps);
    this.clients = new ClientService(deps);
    this.payments = new PaymentService(deps);
  }

  async contract(loanId: string): Promise<ContractDocument> {
    const detail = await this.loans.get(loanId);
    const client = await this.clients.get(detail.loan.clientId);
    const settings = await loadSettings(this.driver);
    const actor = this.actor('loans.view');
    const generatedAt = this.nowIso();
    const { bytes, contractNumber } = buildContractPdf({
      loan: detail.loan,
      client,
      settings,
      generatedAt,
      generatedByName: actor.displayName,
    });
    const hash = await sha256Hex(bytes);
    await this.loans.recordContract(loanId, hash);
    return {
      bytes,
      fileName: `${contractNumber}.pdf`,
      contractNumber,
      hash,
    };
  }

  async receipt(paymentId: string, options: { width?: number; cut?: boolean } = {}): Promise<ReceiptDocument> {
    const payment = await this.payments.get(paymentId, { withSignature: true });
    const client = await this.clients.get(payment.clientId);
    const settings = await loadSettings(this.driver);
    const model = buildReceiptModel(payment, settings, client.docNumber);
    const bytes = buildReceiptPdf(model);
    return {
      bytes,
      escpos: buildReceiptEscPos(model, {
        width: options.width ?? RECEIPT_WIDTHS.mm58,
        cut: options.cut !== false,
        openDrawer: false,
      }),
      text: buildReceiptText(model, options.width ?? RECEIPT_WIDTHS.mm58),
      fileName: `${payment.receiptNumber}.pdf`,
      model,
    };
  }
}
