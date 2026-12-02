// Payment provider boundary. Checkout, refunds and transfers only talk to this interface.
// IMPORTANT: no real payment API is implemented. The "dev" provider simulates outcomes and moves no money.
import { randomToken } from '@/server/lib/crypto';
import { AppError } from '@/server/lib/errors';

export type PaymentResult = { ok: true; ref: string } | { ok: false; error: string };

export interface PaymentProvider {
  readonly name: string;
  /** True only for a provider that actually moves money. Shown in the UI so nobody mistakes simulation for payment. */
  readonly movesMoney: boolean;
  charge(input: { amountCents: number; idempotencyKey: string; description: string; sourceToken?: string; customerRef?: string }): Promise<PaymentResult>;
  chargeCardOnFile(input: { amountCents: number; idempotencyKey: string; description: string; vendorId: string }): Promise<PaymentResult>;
  refund(input: { paymentRef: string | null; amountCents: number; idempotencyKey: string; reason: string }): Promise<PaymentResult>;
  createPaymentLink(input: { amountCents: number; description: string; referenceId: string }): Promise<{ url: string; ref: string }>;
}

/** Development adapter: deterministic simulation. sourceToken "dev-decline" simulates a card decline. */
export class DevPaymentProvider implements PaymentProvider {
  readonly name = 'dev';
  readonly movesMoney = false;
  async charge(i: { amountCents: number; sourceToken?: string }): Promise<PaymentResult> {
    if (i.amountCents < 0) return { ok: false, error: 'Negative amount' };
    if (i.sourceToken === 'dev-decline') return { ok: false, error: 'Card declined (simulated)' };
    return { ok: true, ref: `dev_pay_${randomToken(9)}` };
  }
  async chargeCardOnFile(): Promise<PaymentResult> { return { ok: true, ref: `dev_cof_${randomToken(9)}` }; }
  async refund(i: { amountCents: number }): Promise<PaymentResult> {
    if (i.amountCents <= 0) return { ok: false, error: 'Refund amount must be positive' };
    return { ok: true, ref: `dev_ref_${randomToken(9)}` };
  }
  async createPaymentLink(i: { referenceId: string }) { return { url: `/vendor/pay/${i.referenceId}`, ref: `dev_link_${randomToken(6)}` }; }
}

/**
 * Square adapter — interface only. Wire the Web Payments SDK token (sourceToken) into
 * Payments API CreatePayment, Customers/Cards API for card on file, Refunds API, Checkout API payment links,
 * and webhooks for reconciliation. Every method refuses until implemented, so it can never pretend to succeed.
 */
export class SquarePaymentProvider implements PaymentProvider {
  readonly name = 'square';
  readonly movesMoney = true;
  private notReady(): never { throw new AppError(501, 'payments_not_configured', 'Square payments are not integrated yet. Set PAYMENT_PROVIDER=dev for development.'); }
  async charge(): Promise<PaymentResult> { this.notReady(); }
  async chargeCardOnFile(): Promise<PaymentResult> { this.notReady(); }
  async refund(): Promise<PaymentResult> { this.notReady(); }
  async createPaymentLink(): Promise<{ url: string; ref: string }> { this.notReady(); }
}

let provider: PaymentProvider | null = null;
export function payments(): PaymentProvider {
  if (!provider) provider = process.env.PAYMENT_PROVIDER === 'square' ? new SquarePaymentProvider() : new DevPaymentProvider();
  return provider;
}
