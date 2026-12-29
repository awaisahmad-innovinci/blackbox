import { useEffect, useState } from "react";
import QRCode from "qrcode";
import type { SaleDetail, SalePaymentMethod } from "@blackbox/shared";
import {
  THERMAL_RECEIPT_CLASS,
  ThermalReceiptBarcode,
  ThermalReceiptHeader,
  ThermalRule,
  ThermalSaleLineItems,
  ThermalTotalsRow,
  formatMoney,
  formatReceiptDateTime,
} from "./thermal-receipt-shared";

function FbrInvoiceQr({ value }: { value: string }) {
  const [src, setSrc] = useState<string | null>(null);
  useEffect(() => {
    let cancelled = false;
    void QRCode.toDataURL(value, {
      errorCorrectionLevel: "M",
      margin: 0,
      width: 300,
    })
      .then((url) => {
        if (!cancelled) setSrc(url);
      })
      .catch(() => {
        if (!cancelled) setSrc(null);
      });
    return () => {
      cancelled = true;
    };
  }, [value]);
  if (!src) return null;
  return (
    <img
      src={src}
      alt="FBR invoice QR"
      className="h-[25mm] w-[25mm] [image-rendering:pixelated]"
    />
  );
}

function paymentMethodLabel(method: SalePaymentMethod): string {
  if (method === "CASH") return "Cash";
  if (method === "CARD") return "Card";
  return "Credit";
}

function round4(n: number): number {
  return Math.round(n * 10000) / 10000;
}

export type SaleReturnCreditReceipt = {
  returnNumber: string;
  amount: number;
  cashBack?: number;
};

export function SaleThermalReceipt({
  detail,
  businessName,
  businessAddress,
  businessPhone,
  cashierName,
  returnCredit,
  fbrEnabled = false,
}: {
  detail: SaleDetail;
  businessName: string;
  businessAddress?: string;
  businessPhone?: string;
  cashierName: string;
  returnCredit?: SaleReturnCreditReceipt;
  fbrEnabled?: boolean;
}) {
  const totalQtyInclFoc = detail.items.reduce(
    (sum, item) => sum + item.quantity + (item.focQuantity ?? 0),
    0,
  );
  const { date, time } = formatReceiptDateTime(detail.postedAt);
  const creditAmount = returnCredit?.amount ?? 0;
  const netAmount = round4(Math.max(0, detail.total - creditAmount));
  const cashBackFromCredit =
    returnCredit?.cashBack ?? round4(Math.max(0, creditAmount - detail.total));
  const amountDue = netAmount;
  const hasCashOverpay =
    detail.cashTendered != null && detail.cashTendered > amountDue;
  const cashChange = hasCashOverpay
    ? round4(detail.cashTendered! - amountDue)
    : 0;
  const grossTotal = round4(
    detail.items.reduce((sum, item) => sum + item.unitPrice * item.quantity, 0),
  );
  const discountTotal = round4(
    Math.max(
      0,
      grossTotal - detail.items.reduce((sum, item) => sum + item.lineTotal, 0),
    ),
  );
  const focValue = round4(
    detail.items.reduce(
      (sum, item) => sum + item.unitPrice * (item.focQuantity ?? 0),
      0,
    ),
  );
  const youSaved = round4(discountTotal + focValue);
  // ponytail: FBR charges = whatever the total holds beyond goods + tax (0 on DI; Rs 1 once IMS adds it).
  const fbrCharges = Math.max(
    0,
    Math.round(
      detail.total - detail.subtotal - detail.gstAmount - detail.salesTaxAmount,
    ),
  );
  const showFbrNumber = Boolean(detail.fbrInvoiceNumber);
  const showFbrError =
    fbrEnabled &&
    !showFbrNumber &&
    detail.fbrStatus === "failed" &&
    Boolean(detail.fbrError);

  return (
    <article data-thermal-receipt data-sale-receipt className={THERMAL_RECEIPT_CLASS}>
      <ThermalReceiptHeader
        businessName={businessName}
        businessAddress={businessAddress}
        businessPhone={businessPhone}
        ntn={detail.fbrSellerNtn}
      />

      <section className="mt-1 grid grid-cols-[1fr_1.15fr] overflow-hidden rounded border border-black text-left text-[13px]">
        <div className="border-r border-black px-1 py-0.5">
          <p className="font-bold">Bill #</p>
          <p className="whitespace-nowrap">{detail.saleNumber}</p>
        </div>
        <div className="px-1 py-0.5 leading-tight">
          <p>
            <span className="font-bold">Date </span>
            {date}
          </p>
          <p>
            <span className="font-bold">At </span>
            {time}
          </p>
        </div>
      </section>
      <section className="mt-1 rounded border border-black px-1 py-0.5 text-left text-[13px]">
        <p>
          <span className="inline-block w-[22mm] font-bold">KPO :</span>
          {cashierName}
        </p>
        <p>
          <span className="inline-block w-[22mm] font-bold">Customer :</span>
          {detail.customerName}
        </p>
      </section>
      {detail.status === "VOID" ? (
        <p className="pt-0.5 text-center text-sm font-bold">*** VOID ***</p>
      ) : null}

      <ThermalReceiptBarcode value={detail.saleNumber} />

      <ThermalSaleLineItems items={detail.items} />

      <section className="mt-1 flex items-stretch gap-1 text-[13px] [&_span]:text-[13px]">
        <div className="flex w-[22mm] shrink-0 flex-col self-start rounded border border-black text-center">
          <p className="border-b border-black py-0.5 font-bold">Total Unit</p>
          <p className="py-1 text-[20px] font-bold tabular-nums">
            {totalQtyInclFoc}
          </p>
        </div>
        <div className="min-w-0 flex-1 rounded border border-black px-1 py-0.5">
          <ThermalTotalsRow label="Total" value={formatMoney(grossTotal)} />
          <ThermalTotalsRow label="Discount" value={formatMoney(discountTotal)} />
          {detail.salesTaxAmount > 0 ? (
            <ThermalTotalsRow
              label={`Sales tax (${detail.salesTaxRate}%)`}
              value={formatMoney(detail.salesTaxAmount)}
            />
          ) : null}
          {fbrEnabled ? (
            <ThermalTotalsRow label="FBR Charges" value={formatMoney(fbrCharges)} />
          ) : null}
          {returnCredit ? (
            <ThermalTotalsRow
              label={`Return (${returnCredit.returnNumber})`}
              value={`−${formatMoney(returnCredit.amount)}`}
            />
          ) : null}
          <div className="mt-0.5 flex justify-between border-t border-black pt-0.5 font-bold">
            <span>Net Amount</span>
            <span className="tabular-nums !text-[18px]">{formatMoney(netAmount)}</span>
          </div>
        </div>
      </section>

      <section className="mt-0.5 space-y-0.5 pl-[23mm] [&_span]:text-[13px] [&_span]:font-bold">
        {detail.payments.map((payment) => (
          <ThermalTotalsRow
            key={payment.id}
            label={
              payment.method === "CASH" && hasCashOverpay
                ? "Paid"
                : paymentMethodLabel(payment.method)
            }
            value={formatMoney(
              payment.method === "CASH" && hasCashOverpay
                ? detail.cashTendered!
                : payment.amount,
            )}
          />
        ))}
        {hasCashOverpay ? (
          <ThermalTotalsRow label="Cash Back" value={formatMoney(cashChange)} />
        ) : null}
        {returnCredit && cashBackFromCredit > 0 ? (
          <ThermalTotalsRow
            label="Cash back (return)"
            value={formatMoney(cashBackFromCredit)}
          />
        ) : null}
      </section>

      <p className="mt-1.5 text-left text-[14px] font-bold">
        You Saved Rs. {formatMoney(youSaved)}
      </p>

      {showFbrNumber && detail.fbrInvoiceNumber ? (
        <section className="mt-1 break-inside-avoid text-left">
          <p className="text-[13px] font-bold">
            FBR Invoice # :{" "}
            <span className="font-semibold break-all">
              {detail.fbrInvoiceNumber}
            </span>
          </p>
          <div className="mt-1 flex items-center justify-around">
            <FbrInvoiceQr value={detail.fbrInvoiceNumber} />
            <div className="flex flex-col items-center leading-none">
              <span className="text-[24px] font-black tracking-wider">FBR</span>
              <span className="mt-0.5 rounded-md bg-black px-3 py-1 text-[40px] leading-none font-black tracking-wide text-white">
                POS
              </span>
            </div>
          </div>
        </section>
      ) : showFbrError ? (
        <p className="mt-1 text-center text-xs font-bold">{detail.fbrError}</p>
      ) : null}

      <section className="mt-2 text-left text-[12px] leading-snug">
        <p className="text-[13px] font-bold">Customer&apos;s Undertaking:</p>
        <p>
          I have checked goods and have no complaints in this regard.
          {businessPhone?.trim()
            ? ` For any assistance please contact customer care ${businessPhone.trim()}.`
            : null}
        </p>
      </section>

      <section className="mt-1.5 text-left text-[11px] leading-snug">
        <p className="mb-0.5 text-[13px] font-bold">Return &amp; Exchange Policy:</p>
        <ol className="list-decimal pl-4 text-left">
          <li>Items can only be exchanged within 7 days of purchase.</li>
          <li>Original receipt must be presented for exchange.</li>
          <li>Products sold under offer/discount/promotion cannot be exchanged.</li>
        </ol>
      </section>

      <section className="mt-1.5 text-left text-[14px] leading-snug">
        <p>Thank You For Visit</p>
        <p>No Bill No Return</p>
      </section>

      <ThermalRule />

      <footer className="text-center text-[11px] leading-tight font-bold">
        <p>This software design &amp; developed by</p>
        <p>Innovinci Technologies · www.innovincitech.com</p>
      </footer>

      <div className="thermal-receipt-feed" aria-hidden="true" />
    </article>
  );
}
