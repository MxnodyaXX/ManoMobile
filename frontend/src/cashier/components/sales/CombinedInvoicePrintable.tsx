"use client";

import { useEffect, useState, type Ref } from "react";
import { ReceiptFlowRender } from "@/cashier/components/shared/ReceiptRender";
import { fetchDefaultReceiptTemplate, type ReceiptTemplate } from "@/lib/repair/receiptTemplates";
import type { ReceiptData, TableSource } from "@/lib/repair/receiptElements";
import type { InvoiceRepairLine } from "@/cashier/components/sales/DealerInvoicePrintable";
import { extraLineTotal, type ExtraLine } from "@/cashier/components/sales/AddProductsModal";
import { SHOP_DETAILS } from "@/lib/shop";
import { publicOrigin } from "@/lib/siteUrl";

/**
 * One bill for a visit that was both a repair and a sale: the repairs in one
 * table, the products in another, and one set of totals under both.
 *
 * Prints the default "Repair + Products Invoice" designed in Admin → Barcode →
 * Repairs → Receipts. Until one is designed, a plain built-in layout prints
 * instead, so the bill is never missing a section.
 */

export interface CombinedInvoiceProps {
  invoiceNo: string;
  createdAt: string;
  customer: { name: string; phone: string; nic: string };
  repairs: InvoiceRepairLine[];
  products: ExtraLine[];
  /** Taken off the bill as a whole, on top of any per-line discounts. */
  invoiceDiscount: number;
  totalAdvance: number;
  amountReceivedNow: number;
  dueAmount: number;
  ref?: Ref<HTMLDivElement>;
}

const n = (v: number) => v.toLocaleString();
const deviceOf = (r: InvoiceRepairLine) => [r.brand, r.model].filter(Boolean).join(" ");
/** A Cash Return pays the customer back, so it takes away from the bill. */
export const repairLineTotal = (r: InvoiceRepairLine) =>
  (r.cashReturnAmount ?? 0) > 0 ? -(r.cashReturnAmount ?? 0) : r.unitPrice - r.discount;

/** Everything the bill adds up to, worked out once for both layouts. */
function totalsOf(p: CombinedInvoiceProps) {
  const repairTotal = p.repairs.reduce((s, r) => s + repairLineTotal(r), 0);
  const productsTotal = p.products.reduce((s, l) => s + extraLineTotal(l), 0);
  const subtotal = repairTotal + productsTotal;
  const total = Math.max(0, subtotal - p.invoiceDiscount);
  return { repairTotal, productsTotal, subtotal, total, paid: p.totalAdvance + p.amountReceivedNow };
}

export default function CombinedInvoicePrintable(props: CombinedInvoiceProps) {
  const { invoiceNo, createdAt, customer, repairs, products, invoiceDiscount, totalAdvance, amountReceivedNow, dueAmount, ref } = props;
  const t = totalsOf(props);

  // undefined = still checking, null = nothing designed (built-in layout).
  const [template, setTemplate] = useState<ReceiptTemplate | null | undefined>(undefined);
  useEffect(() => {
    let active = true;
    fetchDefaultReceiptTemplate("combinedInvoice")
      .then(x => { if (active) setTemplate(x && x.elements.length > 0 ? x : null); })
      .catch(() => { if (active) setTemplate(null); });
    return () => { active = false; };
  }, []);

  const lineDiscounts = repairs.reduce((s, r) => s + r.discount, 0) + products.reduce((s, l) => s + l.discount, 0);
  const header: ReceiptData = {
    jobId: repairs.map(r => r.id).join(", "),
    customer: customer.name || repairs[0]?.customerName || "Walk-in",
    phone: customer.phone,
    nic: customer.nic,
    email: "",
    address: "",
    device: repairs.map(deviceOf).filter(Boolean).join(", "),
    imei: repairs.map(r => r.imei).filter(Boolean).join(", "),
    estimate: n(t.repairTotal),
    advance: n(totalAdvance),
    remarks: "",
    date: createdAt,
    createdBy: "MANOMOBILE",
    trackUrl: repairs[0] ? `${publicOrigin()}/track?job=${encodeURIComponent(repairs[0].id)}` : "",
    shopName: SHOP_DETAILS.name,
    shopTagline: SHOP_DETAILS.tagline,
    shopPhone: SHOP_DETAILS.phone,
    shopEmail: SHOP_DETAILS.email,
    shopWebsite: SHOP_DETAILS.website,
    shopAddress: SHOP_DETAILS.address,
    bankName: SHOP_DETAILS.bankName,
    bankAccountNumber: SHOP_DETAILS.bankAccountNumber,
    bankAccountHolder: SHOP_DETAILS.bankAccountHolder,
    invoiceNo,
    warranty: "",
    repairTotal: n(t.repairTotal),
    productsTotal: n(t.productsTotal),
    finalBill: n(t.total),
    subtotal: n(t.subtotal),
    // The invoice-wide discount plus every line's, i.e. all that came off.
    discount: n(invoiceDiscount + lineDiscounts),
    total: n(t.total),
    lineTotal: n(t.total),
    finalAmount: n(t.total),
    received: n(amountReceivedNow),
    paidAmount: n(t.paid),
    dueAmount: n(dueAmount),
    dueAfterPayment: n(dueAmount),
    paymentType: dueAmount > 0 ? "CREDIT" : "CASH / FULL",
    adminApprover: "",
    itemCount: String(repairs.length + products.reduce((s, l) => s + l.qty, 0)),
  };

  const rows: Record<TableSource, ReceiptData[]> = {
    repairs: repairs.map(r => ({
      ...header,
      jobId: r.id,
      device: deviceOf(r),
      imei: r.imei,
      fault: r.issue,
      technician: r.technician,
      technicianRemarks: r.techRemarks ?? "",
      warranty: r.warranty,
      itemType: "Repair",
      itemName: `${r.id} ${deviceOf(r)}`.trim(),
      qty: "1",
      advance: n(r.advance),
      estimate: (r.cashReturnAmount ?? 0) > 0 ? "" : n(r.unitPrice),
      discount: n(r.discount),
      lineTotal: n(repairLineTotal(r)),
    })),
    products: products.map(l => ({
      ...header,
      jobId: "", device: "", imei: "", warranty: "",
      itemType: "Accessory",
      itemName: l.name,
      itemCode: l.code,
      qty: String(l.qty),
      estimate: n(l.unitPrice),
      discount: n(l.discount),
      lineTotal: n(extraLineTotal(l)),
    })),
  };

  if (template) {
    return (
      <div ref={ref} style={{ background: "#fff" }}>
        <ReceiptFlowRender
          elements={template.elements}
          data={header}
          rows={rows}
          widthMm={template.pageWidthMm}
          heightMm={template.pageHeightMm}
        />
      </div>
    );
  }

  // ── Built-in layout ──
  const th: React.CSSProperties = { padding: "4px 6px", border: "1px solid #999", background: "#f0f0f0", fontWeight: 700, fontSize: 10, textAlign: "left", whiteSpace: "nowrap", printColorAdjust: "exact", WebkitPrintColorAdjust: "exact" };
  const td: React.CSSProperties = { padding: "4px 6px", border: "1px solid #ccc", fontSize: 10, verticalAlign: "top" };
  const right: React.CSSProperties = { textAlign: "right" };
  const heading = (text: string) => (
    <p style={{ fontSize: 11, fontWeight: 800, letterSpacing: "0.06em", margin: "12px 0 5px" }}>{text}</p>
  );
  const subtotalRow = (cols: number, label: string, amount: number) => (
    <tr>
      <td colSpan={cols - 1} style={{ padding: "5px 6px 0", textAlign: "right", fontWeight: 700, fontSize: 10.5 }}>{label}</td>
      <td style={{ padding: "5px 6px 0", textAlign: "right", fontWeight: 700, fontSize: 10.5, whiteSpace: "nowrap" }}>Rs. {n(amount)}</td>
    </tr>
  );
  const sumRow = (label: string, value: string, strong = false) => (
    <div style={{ display: "flex", justifyContent: "space-between", fontSize: strong ? 12.5 : 10.5, fontWeight: strong ? 800 : 400, ...(strong ? { borderTop: "2px solid #000", paddingTop: 4, marginTop: 2 } : {}) }}>
      <span style={{ color: strong ? "#000" : "#555" }}>{label}</span>
      <span style={{ fontWeight: strong ? 800 : 600 }}>{value}</span>
    </div>
  );

  return (
    <div
      ref={ref}
      // Not stored until the design check is done: a shop with a design must
      // never have this plain layout filed as its invoice.
      data-template-pending={template === undefined ? "1" : undefined}
      style={{ background: "#fff", padding: "24px 32px", fontFamily: "Arial, Helvetica, sans-serif", color: "#000", boxSizing: "border-box" }}
    >
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: 20 }}>
        <div>
          <p style={{ fontSize: 16, fontWeight: 900, margin: 0 }}>{SHOP_DETAILS.name}</p>
          <p style={{ fontSize: 9.5, color: "#444", margin: "3px 0 0" }}>{[SHOP_DETAILS.address, SHOP_DETAILS.phone].filter(Boolean).join(" · ")}</p>
        </div>
        <div style={{ textAlign: "right" }}>
          <p style={{ fontSize: 18, fontWeight: 900, letterSpacing: "0.05em", margin: 0 }}>SALES INVOICE</p>
          <p style={{ fontSize: 10.5, fontWeight: 700, margin: "4px 0 0" }}>{invoiceNo}</p>
          <p style={{ fontSize: 9.5, color: "#444", margin: "2px 0 0" }}>{createdAt}</p>
        </div>
      </div>
      <p style={{ fontSize: 11, fontWeight: 700, margin: "12px 0 0" }}>
        CUSTOMER: {header.customer.toUpperCase()}{customer.phone ? `  ·  ${customer.phone}` : ""}
      </p>

      {heading("REPAIRS")}
      <table style={{ width: "100%", borderCollapse: "collapse" }}>
        <thead>
          <tr>
            {["No.", "Job No.", "Device", "IMEI", "Warranty", "Price", "Discount", "Line Total"].map((h, i) => (
              <th key={h} style={{ ...th, ...(i >= 5 ? right : {}) }}>{h}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {repairs.map((r, i) => (
            <tr key={r.id}>
              <td style={td}>{i + 1}</td>
              <td style={td}>{r.id}</td>
              <td style={td}>{deviceOf(r) || "—"}</td>
              <td style={{ ...td, fontFamily: "monospace" }}>{r.imei || "—"}</td>
              <td style={td}>{r.warranty || "—"}</td>
              <td style={{ ...td, ...right }}>{(r.cashReturnAmount ?? 0) > 0 ? "Cash return" : n(r.unitPrice)}</td>
              <td style={{ ...td, ...right }}>{r.discount > 0 ? n(r.discount) : "—"}</td>
              <td style={{ ...td, ...right, fontWeight: 700 }}>{n(repairLineTotal(r))}</td>
            </tr>
          ))}
          {subtotalRow(8, "Repairs", t.repairTotal)}
        </tbody>
      </table>

      {heading("PRODUCTS")}
      <table style={{ width: "100%", borderCollapse: "collapse" }}>
        <thead>
          <tr>
            {["No.", "Item", "Code", "Qty", "Unit Price", "Discount", "Line Total"].map((h, i) => (
              <th key={h} style={{ ...th, ...(i >= 3 ? right : {}) }}>{h}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {products.map((l, i) => (
            <tr key={`${l.productId}-${i}`}>
              <td style={td}>{i + 1}</td>
              <td style={td}>{l.name}</td>
              <td style={td}>{l.code || "—"}</td>
              <td style={{ ...td, ...right }}>{l.qty}</td>
              <td style={{ ...td, ...right }}>{n(l.unitPrice)}</td>
              <td style={{ ...td, ...right }}>{l.discount > 0 ? n(l.discount) : "—"}</td>
              <td style={{ ...td, ...right, fontWeight: 700 }}>{n(extraLineTotal(l))}</td>
            </tr>
          ))}
          {subtotalRow(7, "Products", t.productsTotal)}
        </tbody>
      </table>

      <div style={{ display: "flex", justifyContent: "flex-end", marginTop: 14 }}>
        <div style={{ width: 270, display: "flex", flexDirection: "column", gap: 3 }}>
          {sumRow("Repairs", `Rs. ${n(t.repairTotal)}`)}
          {sumRow("Products", `Rs. ${n(t.productsTotal)}`)}
          {invoiceDiscount > 0 && sumRow("Invoice discount", `− Rs. ${n(invoiceDiscount)}`)}
          {sumRow("FINAL BILL", `Rs. ${n(t.total)}`, true)}
          {totalAdvance > 0 && sumRow("Advance (paid before)", `Rs. ${n(totalAdvance)}`)}
          {amountReceivedNow > 0 && sumRow("Paid now", `Rs. ${n(amountReceivedNow)}`)}
          <div style={{
            display: "flex", justifyContent: "space-between", fontSize: 11, fontWeight: 700, marginTop: 3, padding: "3px 6px", borderRadius: 4,
            background: dueAmount > 0 ? "#fff8e1" : "#f0fdf4", border: `1px solid ${dueAmount > 0 ? "#f59e0b" : "#4ade80"}`,
            color: dueAmount > 0 ? "#b45309" : "#166534", printColorAdjust: "exact", WebkitPrintColorAdjust: "exact",
          }}>
            <span>{dueAmount > 0 ? "BALANCE DUE" : "SETTLED"}</span>
            <span>{dueAmount > 0 ? `Rs. ${n(dueAmount)}` : "✓"}</span>
          </div>
        </div>
      </div>

      <p style={{ marginTop: 16, fontSize: 9, color: "#666", textAlign: "center" }}>
        This is a computer-generated invoice. No signature required.
      </p>
    </div>
  );
}
