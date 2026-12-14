"use client";

import type { Ref } from "react";
import JobIssuePrintable, { type IssueInvoiceData } from "@/cashier/components/repair/JobIssuePrintable";
import DealerInvoicePrintable, { DEALER_INVOICE_PAGE_CSS, type DealerInvoiceExtraLine } from "@/cashier/components/sales/DealerInvoicePrintable";
import { useRepair, findDealer, isInHouseDealer } from "@/cashier/contexts/RepairContext";
import type { RepairJob } from "@/cashier/contexts/RepairContext";
import { extraLineTotal, type ExtraLine } from "@/cashier/components/sales/AddProductsModal";
import CombinedInvoicePrintable from "@/cashier/components/sales/CombinedInvoicePrintable";

export type { InvoiceRepairLine } from "@/cashier/components/sales/DealerInvoicePrintable";
import type { InvoiceRepairLine } from "@/cashier/components/sales/DealerInvoicePrintable";

/**
 * The repair invoice, as paper.
 *
 * Two layouts under one component: Mano Mobile's own customers get the Job
 * Issue Invoice template, one page per device; an outside dealer gets a
 * sales invoice with every device as a line. Which one is decided by the
 * dealer, the same way everywhere else in the app.
 *
 * Lifted out of Repair Sales so it can be drawn from two places: the checkout
 * at the moment of sale, and Sales History for a past sale whose printed
 * document was never stored — an invoice marked as issued without a print,
 * or one from before documents were kept. Both feed it the same figures; the
 * second reconstructs them from the sale row and its jobs.
 */

export interface RepairInvoiceProps {
  invoiceNo: string;
  createdAt: string;
  dealer: string;
  customer: { name: string; phone: string; nic: string };
  isCredit: boolean;
  amountReceivedNow: number;
  dueAmount: number;
  totalAdvance: number;
  /** Taken off the bill as a whole, on top of any per-line discounts. */
  invoiceDiscount?: number;
  creditRecordMade?: boolean;
  repairs: InvoiceRepairLine[];
  /** Products sold on the same invoice, printed in their own section. */
  extras?: ExtraLine[];
  /** The element every print and store handler copies the outerHTML of. */
  ref?: Ref<HTMLDivElement>;
}

/** Paper size is part of the document: an in-house repair slip is A5
 *  landscape, a dealer invoice A5 landscape too (see DealerInvoicePrintable).
 *  Stored alongside the markup so a reprint months later comes out the same
 *  shape rather than on whatever the reprinting screen defaults to. */
export const repairInvoicePageCss = (inHouse: boolean) =>
  inHouse ? "@page { size: A5 landscape; margin: 0; }" : DEALER_INVOICE_PAGE_CSS;

const invTh: React.CSSProperties = {
  padding: "5px 7px", border: "1px solid #999",
  fontWeight: 700, fontStyle: "italic", textAlign: "left",
  whiteSpace: "nowrap", fontSize: 10.5, background: "#f0f0f0",
};
const invTd: React.CSSProperties = {
  padding: "4px 7px", border: "1px solid #ccc", fontSize: 10.5, fontStyle: "italic",
};

export default function RepairInvoicePrintable({
  invoiceNo, createdAt, dealer, customer, isCredit, amountReceivedNow, dueAmount, totalAdvance,
  invoiceDiscount = 0, creditRecordMade = false, repairs, extras = [], ref,
}: RepairInvoiceProps) {
  const { dealers } = useRepair();
  const paidAmount  = totalAdvance + amountReceivedNow;
  // Mano Mobile's own customers get the job-receipt template; external dealers get a sales invoice.
  const isManoMobile = isInHouseDealer(dealers, dealer);
  const dealerRecord = findDealer(dealers, dealer);
  const today = new Date().toISOString().slice(0, 10);
  const mapToJob = (r: InvoiceRepairLine): RepairJob => ({
    id: r.id,
    customerName: customer.name || r.customerName,
    phone: customer.phone || "—",
    brand: r.brand,
    model: r.model,
    issue: "Repair",
    technician: "—",
    status: "Completed",
    priority: "Normal",
    // The gross price, not the net of discount — JobIssuePrintable computes
    // its own "Line total" as estimatedCost − discount, so a net figure here
    // made the discount come off twice (once here, once there).
    estimatedCost: r.unitPrice,
    advancePaid: r.advance,
    createdAt: today,
    estimatedCompletion: today,
    completedAt: today,
    imei: r.imei,
    jobWarranty: r.warranty,
    dealer: r.dealer,
  });

  // One IssueInvoiceData per device — this invoice can bundle several repairs
  // under one invoice number, but the Job Issue Invoice template is a
  // per-job document, so each device gets its own page under that shared
  // number. Its own discount/advance are known exactly; the extra cash paid
  // today (amountReceivedNow) is a whole-invoice figure with no clean per-
  // device split, so it isn't attributed to any single page here.
  const mapToIssueData = (r: InvoiceRepairLine): IssueInvoiceData => {
    // amountReceivedNow is what the whole invoice took in today, on top of
    // any advance — a single figure with no clean per-device split once
    // there's more than one thing on the bill (see the comment above). When
    // this job is the only thing on the invoice, though, there is nothing
    // else it could belong to, so crediting it here is exact, not a guess —
    // and without it, a job paid in full at pickup with no advance printed
    // as "Paid Rs. 0 / CREDIT DUE" for the whole price.
    const receivedHere = repairs.length === 1 && extras.length === 0 ? amountReceivedNow : 0;
    const paidAmount = r.advance + receivedHere;
    const due = Math.max(0, r.unitPrice - r.discount - paidAmount);
    return {
      job: mapToJob(r),
      name: customer.name || r.customerName,
      phone: customer.phone,
      nic: customer.nic,
      email: "",
      imei: r.imei,
      discount: r.discount,
      paidAmount,
      dueAmount: due,
      isCredit: due > 0,
      adminApprover: "",
      warranty: r.warranty,
      invoiceNo,
      createdAt,
    };
  };

  // A visit that was a repair and a sale: one bill, a table for each.
  if (isManoMobile && extras.length > 0) {
    return (
      <CombinedInvoicePrintable
        ref={ref}
        invoiceNo={invoiceNo}
        createdAt={createdAt}
        customer={customer}
        repairs={repairs}
        products={extras}
        invoiceDiscount={invoiceDiscount}
        totalAdvance={totalAdvance}
        amountReceivedNow={amountReceivedNow}
        dueAmount={dueAmount}
      />
    );
  }

  return isManoMobile ? (
      /* Mano Mobile → the Job Issue Invoice template, one page per device */
      <div ref={ref} style={{ background: "#ffffff" }}>
        {repairs.map((r, i) => (
          <div key={r.id} style={{ pageBreakAfter: i < repairs.length - 1 ? "always" : "auto", borderBottom: i < repairs.length - 1 ? "2px dashed #bbb" : "none" }}>
            <JobIssuePrintable data={mapToIssueData(r)} />
          </div>
        ))}
      </div>
    ) : (
      <DealerInvoicePrintable
        ref={ref}
        invoiceNo={invoiceNo}
        createdAt={createdAt}
        dealerName={dealerRecord?.name ?? dealer}
        dealerAddress={dealerRecord?.address}
        dealerContact={dealerRecord?.contact}
        dealerId={dealerRecord?.id ?? null}
        repairs={repairs}
        extras={extras.map((l): DealerInvoiceExtraLine => ({ id: String(l.productId), name: l.name, lineTotal: extraLineTotal(l) }))}
        paidAmount={paidAmount}
        dueAmount={dueAmount}
      />
    );
}
