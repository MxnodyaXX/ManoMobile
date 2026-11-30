"use client";

import { useState, useRef, useMemo, useEffect, useCallback, forwardRef } from "react";
import { useIsMobile } from "@/cashier/hooks/useIsMobile";
import { useCashRegister } from "@/cashier/contexts/CashRegisterContext";
import ExportButtons from "@/cashier/components/shared/ExportButtons";
import { exportToPdf, exportToExcel, exportToPng } from "@/cashier/utils/exportUtils";
import { useRepair, jobLabel, jobMatchesView, VIEW_META, findDealer, isInHouseDealer, dealerKey, IN_HOUSE_DEALER } from "@/cashier/contexts/RepairContext";
import type { JobStatus, RepairJob, RepairView } from "@/cashier/contexts/RepairContext";
export type { JobStatus, RepairJob } from "@/cashier/contexts/RepairContext";
import { createPortal } from "react-dom";
import JobReceiptPrintable from "./JobReceiptPrintable";
import JobTimeline, { useJobTimeline } from "./JobTimeline";
import JobIssuePrintable, { type IssueInvoiceData } from "./JobIssuePrintable";
import DealerInvoicePrintable, { type InvoiceRepairLine } from "@/cashier/components/sales/DealerInvoicePrintable";
import BarcodeLabelModal from "@/cashier/components/shared/BarcodeLabelModal";
import { useParts } from "@/cashier/contexts/PartsContext";
import { useMyPermissions } from "@/lib/settings/staffRules";
import { useAuth } from "@/lib/auth/AuthContext";
import { useIssueJob, type IssueFormData } from "@/lib/repair/issueJob";
import CreditCustomerPicker from "@/cashier/components/sales/CreditCustomerPicker";
import type { CreditAccount } from "@/lib/credit/api";
import { postJobToCredit } from "@/lib/credit/api";
import { usePersistInvoiceDocument } from "@/lib/sales/invoiceDoc";
import { useTechnicians } from "@/lib/repair/technicians";
import {
  Search, Filter, ChevronDown, MoreHorizontal,
  CheckCircle, Clock, AlertCircle, XCircle, Wrench,
  X, CheckSquare, Send, Printer, ShieldCheck, CreditCard,
  Truck, Ban, FileText, Package, Tag, Info, Save, Pencil, BellRing, RotateCcw,
  Briefcase, User, Smartphone, Wallet, ClipboardList, Building2,
} from "lucide-react";
import { fetchOpenTransfers, transferCost, transferOutcome, AGENT_OUTCOMES, type AgentTransfer } from "@/lib/repair/agents";
import AgentsOutPanel from "@/lib/repair/AgentsOutPanel";
import { notifyJobEvent } from "@/lib/sms/notify";
import { useToast } from "@/lib/ui/toast";
import { DeviceLock } from "@/lib/repair/DeviceLock";
import { useTableSort, SortHeader, type SortValue } from "@/lib/ui/useTableSort";
import { useJobCashReturns, refundRepairAdvance } from "@/lib/accounts/cashReturns";
import { useJobSlot } from "@/lib/repair/useJobSlot";
import { cleanImei, imeiIssue, cleanPhone, phoneIssue, FieldWarning } from "@/lib/ui/identifiers";
import { useWarranty } from "@/cashier/contexts/WarrantyContext";
import { WARRANTY_PERIODS, warrantyLine, periodFromDays, periodOf, outcomeTag, type WarrantyPeriod } from "@/lib/repair/warrantyLine";
import Combobox from "@/cashier/components/shared/Combobox";
import { useDeviceBrands } from "@/lib/repair/brands";
import { useDeviceModelLookup } from "@/lib/repair/deviceModels";
import { normaliseModelNumber } from "@/cashier/data/modelNumbers";
import { phoneMatches } from "@/lib/repair/phoneSearch";
import { docDate } from "@/lib/docDate";
import { requestUnitCost } from "@/lib/repair/partCost";
import { creditSettlements } from "@/lib/repair/creditSettled";
import { useSales } from "@/cashier/contexts/SalesContext";

interface FinishJobData {
  actionTaken: string;
  checkedBy: string[];
  jobStatus: JobStatus;
  advance: number;
  totalPrice: number;
  partsCost: number;
  warranty: string;
}

// ─── Config ───────────────────────────────────────────────────────────────────

const statusConfig: Record<JobStatus, { color: string; bg: string; border: string; icon: any }> = {
  "Non-Issued": { color: "#94a3b8", bg: "rgba(148,163,184,0.08)", border: "rgba(148,163,184,0.2)", icon: Clock },
  "Issued":     { color: "#60a5fa", bg: "rgba(96,165,250,0.08)",  border: "rgba(96,165,250,0.2)",  icon: Wrench },
  "Pending":    { color: "#fbbf24", bg: "rgba(251,191,36,0.08)",  border: "rgba(251,191,36,0.2)",  icon: AlertCircle },
  "Completed":  { color: "#4ade80", bg: "rgba(74,222,128,0.08)",  border: "rgba(74,222,128,0.2)",  icon: CheckCircle },
  "Delivered":  { color: "#a78bfa", bg: "rgba(167,139,250,0.08)", border: "rgba(167,139,250,0.2)", icon: Truck },
  "Cancelled":  { color: "#f87171", bg: "rgba(248,113,113,0.08)", border: "rgba(248,113,113,0.2)", icon: XCircle },
};

const priorityColor: Record<string, string> = {
  Low: "#94a3b8", Normal: "#60a5fa", High: "#fbbf24", Urgent: "#f87171",
};

// ─── Table columns per view ──────────────────────────────────────────────────
//
// Each list shows what that stage of the job is actually about: money and
// priority while the device is waiting, timings once work is under way, and the
// full financial picture once it is repaired. One shared column registry keeps
// a column identical wherever it appears.

type ColId =
  | "jobId" | "customer" | "device" | "issue" | "technician" | "status" | "priority"
  | "deviceIssue" | "estCost" | "quotedCost" | "costDue" | "quotedDue" | "finalBill" | "paidAmount" | "advance" | "balance"
  | "estCompletion" | "created" | "started" | "paused" | "completed" | "issued" | "partsCost" | "jobCost";

const fmtDate = (d?: string) => {
  if (!d) return "—";
  const dt = new Date(d);
  return isNaN(dt.getTime()) ? d : dt.toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric" });
};
const rs = (n: number) => `Rs. ${Math.round(n).toLocaleString("en-LK")}`;

/** Whole days since a job's completedAt — 0 if it isn't completed yet, or the
 *  date is missing/unparseable, rather than a negative number or NaN. */
const daysWaiting = (j: RepairJob): number => {
  if (!j.completedAt) return 0;
  const completed = new Date(j.completedAt).getTime();
  return isNaN(completed) ? 0 : Math.max(0, Math.floor((Date.now() - completed) / 86_400_000));
};

/**
 * Days late against the date the shop promised, or 0.
 *
 * Only for work still open. A finished job that ran late is history, and a
 * red date on it would be telling somebody off for something already done —
 * what matters is the five phones still here that were due days ago.
 *
 * `estimatedCompletion` is a plain date, so it is compared as one: a job due
 * today is not late until tomorrow, whatever the clock says.
 */
const daysOverdue = (j: RepairJob): number => {
  if (!j.estimatedCompletion) return 0;
  if (!["Non-Issued", "Issued", "Pending"].includes(j.status)) return 0;
  const due = new Date(`${j.estimatedCompletion}T23:59:59`).getTime();
  if (isNaN(due)) return 0;
  return Math.max(0, Math.floor((Date.now() - due) / 86_400_000));
};

const isOverdue = (j: RepairJob) => daysOverdue(j) > 0;

/**
 * A due date that says whether it has passed.
 *
 * The date was rendered in the same grey whether it was next week or last
 * week, which is the whole of the problem: the data has always been there and
 * nothing read it back. Five jobs were past their promised date with nothing
 * on screen saying so.
 */
function DueDate({ job }: { job: RepairJob }) {
  const late = daysOverdue(job);
  if (late <= 0) return <span style={muted}>{fmtDate(job.estimatedCompletion)}</span>;
  return (
    <span title={`Promised ${fmtDate(job.estimatedCompletion)} — ${late} day${late === 1 ? "" : "s"} ago`} style={{ display: "inline-flex", alignItems: "center", gap: 5, flexWrap: "wrap" }}>
      <span style={{ fontSize: 11.5, color: "#f87171", fontWeight: 600 }}>{fmtDate(job.estimatedCompletion)}</span>
      <span style={{ fontSize: 9.5, fontWeight: 800, letterSpacing: "0.05em", padding: "1px 5px", borderRadius: 5, color: "#f87171", background: "rgba(248,113,113,0.10)", border: "1px solid rgba(248,113,113,0.30)" }}>
        {late}D LATE
      </span>
    </span>
  );
}

/** Today / this (calendar) week / this (calendar) month, all against the
 *  job's own createdAt — i.e. when it was booked in, not when its status
 *  last changed. Week starts Monday. */
function isWithinDateFilter(createdAt: string, range: "Today" | "Week" | "Month"): boolean {
  const created = new Date(createdAt);
  if (isNaN(created.getTime())) return false;
  const now = new Date();
  if (range === "Today") return created.toDateString() === now.toDateString();
  if (range === "Month") return created.getFullYear() === now.getFullYear() && created.getMonth() === now.getMonth();
  // Week: Monday 00:00 through now.
  const day = (now.getDay() + 6) % 7; // 0 = Monday
  const startOfWeek = new Date(now.getFullYear(), now.getMonth(), now.getDate() - day);
  return created >= startOfWeek;
}

interface ColSpec {
  label: string;
  align?: "left" | "right";
  render: (job: RepairJob) => React.ReactNode;
  /** When present, the table footer totals this across every row currently
   *  shown. Only set on columns that are actually a plain money value on the
   *  job itself — Parts/Labour needs live PartsContext data the column spec
   *  doesn't have access to, so it's left out rather than summed wrong. */
  sum?: (job: RepairJob) => number;
  /**
   * What this column sorts on — the underlying value, not the rendered cell.
   *
   * A cell showing "Rs. 8,500" or "(Rs. 5,000)" sorts as a number; one showing
   * a formatted date sorts as a date. Ordering the rendered string instead is
   * how "Rs. 9,000" ends up after "Rs. 10,000". Columns with no `sortOn` are
   * simply not sortable, which is right for a column of buttons.
   */
  sortOn?: (job: RepairJob) => SortValue;
}

/** Sort order for priority. Alphabetical would put Urgent between Normal and
 *  nothing useful — the ranking is the meaning. */
const PRIORITY_ORDER: Record<string, number> = { Urgent: 0, High: 1, Normal: 2, Low: 3 };

const muted = { fontSize: 11.5, color: "var(--text-muted)" } as const;
const plain = { fontSize: 12.5, color: "var(--text-primary)" } as const;

/**
 * A job nobody is being billed for.
 *
 * Return: the device came back unrepaired. FOC: the work was done and not
 * charged for. Both end with a final bill of zero, and "Rs. 0" in a money
 * column is the one thing that does not distinguish them from each other or
 * from a job somebody simply has not priced yet.
 */
const NOT_CHARGED: Record<string, { label: string; color: string; tint: string; edge: string }> = {
  Return: { label: "RETURN", color: "#f87171", tint: "rgba(248,113,113,0.10)", edge: "rgba(248,113,113,0.30)" },
  FOC:    { label: "FOC",    color: "#a78bfa", tint: "rgba(167,139,250,0.10)", edge: "rgba(167,139,250,0.30)" },
  // Its own blue, distinct from Return's red and FOC's violet, because it is
  // the only one of the three where the shop owes money out.
  "Cash Return": { label: "CASH RETURN", color: "#60a5fa", tint: "rgba(96,165,250,0.10)", edge: "rgba(96,165,250,0.30)" },
};

/** What the shop owes back on this job, or 0. */
const cashReturnOf = (j: RepairJob) =>
  j.completionType === "Cash Return" ? (j.cashReturnAmount ?? 0) : 0;

/**
 * What was actually taken at intake, as opposed to everything paid since.
 *
 * `advancePaid` is written up to the full amount at handover so the balance
 * lands on zero — deliberate, and it makes an "Advance Paid" column read as
 * though every customer paid the whole bill up front. On an instant job, where
 * nothing was taken in advance and the customer paid once at the counter, the
 * column claimed a Rs. 15,800 advance on a repair that had none.
 *
 * The settlement is recorded on the handover, so the advance is what is left
 * after taking it back off. No stored figure changes; only the reading does.
 */
/** Everything this job has been paid: at the counter, plus since on credit. */
const jobPaid = (j: RepairJob) => j.advancePaid + (j.settledOnCredit ?? 0);
/** What it still owes. */
const jobBalance = (j: RepairJob) => j.estimatedCost - jobPaid(j);

const advanceAtIntake = (j: RepairJob) =>
  Math.max(0, j.advancePaid - (j.handover?.balanceSettled ?? 0));

const isNotCharged = (j: RepairJob) => !!j.completionType && j.completionType in NOT_CHARGED;

/** The badge that replaces a money figure, or null when there is a real one. */
function outcomeBadge(j: RepairJob) {
  const cfg = j.completionType ? NOT_CHARGED[j.completionType] : undefined;
  if (!cfg) return null;
  return (
    <span
      title={
        cfg.label === "CASH RETURN" ? "Returned and money owed back to the customer"
          : cfg.label === "RETURN" ? "Returned unrepaired — nothing charged"
          : "Free of charge — nothing billed"
      }
      style={{
        display: "inline-block", fontSize: 10, fontWeight: 800, letterSpacing: "0.06em",
        padding: "2px 7px", borderRadius: 6,
        color: cfg.color, background: cfg.tint, border: `1px solid ${cfg.edge}`,
      }}
    >
      {cfg.label}
    </span>
  );
}

/**
 * "ON AGENT", for a device that is not in the building.
 *
 * It rides beside the status rather than replacing it, the way outcomeBadge
 * does. "Pending" is still true — nobody here is working on it — but on its own
 * it reads as a phone on a shelf upstairs, and the counter is where the
 * customer rings to ask where theirs is. Out at another workshop is the one
 * answer that cannot be guessed from anything else on the row.
 */
function agentBadge(t: AgentTransfer | undefined) {
  if (!t) return null;
  const d = (iso: string) => new Date(iso).toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric" });
  return (
    <span
      title={`Sent to ${t.agentName ?? "an external agent"} on ${d(t.sentAt)}${t.expectedReturn ? ` — due back ${d(t.expectedReturn)}` : ""}`}
      style={{
        display: "inline-flex", alignItems: "center", gap: 4,
        fontSize: 10, fontWeight: 800, letterSpacing: "0.06em",
        padding: "2px 7px", borderRadius: 6,
        color: "#a78bfa", background: "rgba(167,139,250,0.1)", border: "1px solid rgba(167,139,250,0.3)",
      }}
    >
      <Building2 size={9} strokeWidth={2.5} />ON AGENT
    </span>
  );
}

const COLUMNS: Record<ColId, ColSpec> = {
  jobId: {
    sortOn: j => j.id,
    label: "Job ID",
    // For an outside dealer's job, their own number is what gets quoted over
    // the phone and matched against their docket — so it leads, bold, with
    // our RM number underneath as the secondary reference. A job with no
    // dealer number (Mano Mobile's own) just shows the RM number as before.
    render: j => (
      j.dealerJobNo ? (
        <>
          <span style={{ fontSize: 12, fontWeight: 700, color: "var(--accent)" }} title="The dealer's own job number">
            #{j.dealerJobNo}
          </span>
          <p style={{ fontSize: 10.5, color: "var(--text-muted)", marginTop: 2 }} title="Our job number">
            {j.id}
          </p>
        </>
      ) : (
        <span style={{ fontSize: 12, fontWeight: 600, color: "var(--accent)" }}>{j.id}</span>
      )
    ),
  },
  customer: {
    sortOn: j => j.customerName,
    label: "Customer",
    render: j => (
      <>
        <p style={{ fontSize: 13, color: "var(--text-primary)", fontWeight: 500 }}>{j.customerName}</p>
        <p style={{ fontSize: 11, color: "var(--text-muted)", marginTop: 2 }}>{j.phone}</p>
      </>
    ),
  },
  device: { sortOn: j => [j.brand, j.model].filter(Boolean).join(" "), label: "Device", render: j => <p style={plain}>{[j.brand, j.model].filter(Boolean).join(" ") || "—"}</p> },
  // Device and its fault belong together: one column, two lines, the way the
  // customer column already pairs a name with a phone number.
  deviceIssue: {
    sortOn: j => [j.brand, j.model].filter(Boolean).join(" "),
    label: "Device / Issue",
    render: j => (
      <>
        <p style={{ ...plain, fontWeight: 500 }}>{[j.brand, j.model].filter(Boolean).join(" ") || "—"}</p>
        <p style={{ fontSize: 11, color: "var(--text-muted)", marginTop: 2, maxWidth: 210, overflow: "hidden", textOverflow: "ellipsis" }} title={j.issue}>
          {j.issue || "—"}
        </p>
      </>
    ),
  },
  issue: { sortOn: j => j.issue, label: "Issue", render: j => <span style={{ fontSize: 12, color: "var(--text-secondary)" }}>{j.issue || "—"}</span> },
  technician: {
    sortOn: j => j.technician,
    label: "Technician",
    render: j => <span style={{ fontSize: 12, color: "var(--text-secondary)" }}>{j.technician || "Unassigned"}</span>,
  },
  status: { label: "Status", render: () => null },   // rendered specially (badge + icon)
  priority: {
    sortOn: j => PRIORITY_ORDER[j.priority] ?? 99,
    label: "Priority",
    render: j => <span style={{ fontSize: 11, fontWeight: 600, color: priorityColor[j.priority] }}>● {j.priority}</span>,
  },
  estCost: { sortOn: j => j.estimatedCost, label: "Est. Cost", align: "right", render: j => <span style={plain}>{rs(j.estimatedCost)}</span>, sum: j => j.estimatedCost },

  // Once a job is completed, estimatedCost holds the FINAL charge — the quote
  // survives in originalEstimate, so the two can be shown side by side.
  quotedCost: {
    sortOn: j => j.originalEstimate ?? j.estimatedCost,
    label: "Estimated Cost",
    align: "right",
    render: j => <span style={plain}>{rs(j.originalEstimate ?? j.estimatedCost)}</span>,
    sum: j => j.originalEstimate ?? j.estimatedCost,
  },
  /** Everything the customer has actually handed over, advance plus settlement. */
  paidAmount: {
    sortOn: j => jobPaid(j),
    label: "Paid Amount",
    align: "right",
    render: j => {
      const paid = jobPaid(j);
      return paid > 0
        ? <span style={{ fontSize: 12.5, fontWeight: 600, color: "#4ade80" }}>{rs(paid)}</span>
        : <span style={{ fontSize: 12, color: "var(--text-muted)" }}>—</span>;
    },
    sum: j => jobPaid(j),
  },
  finalBill: {
    sortOn: j => (cashReturnOf(j) > 0 ? -cashReturnOf(j) : j.estimatedCost),
    label: "Final Bill",
    align: "right",
    render: j => {
      // Brackets, the accounting convention for a negative, rather than a
      // badge: this IS the bill, it is simply pointing the other way. A row
      // reading "(Rs. 5,000)" says money leaves the shop without needing a
      // second column to explain it.
      const back = cashReturnOf(j);
      if (back > 0) {
        return (
          <span title="Owed back to the customer" style={{ fontSize: 12.5, fontWeight: 700, color: "#60a5fa", fontFamily: "'Plus Jakarta Sans', sans-serif" }}>
            ({rs(back)})
          </span>
        );
      }
      return outcomeBadge(j) ?? <span style={{ ...plain, fontWeight: 700 }}>{rs(j.estimatedCost)}</span>;
    },
    // Money out nets off money in, so a day's column total is what the shop
    // actually billed rather than the gross of two opposite movements.
    sum: j => (cashReturnOf(j) > 0 ? -cashReturnOf(j) : j.estimatedCost),
  },
  advance: {
    sortOn: j => (j.advanceRefundedOn ? 0 : advanceAtIntake(j)),
    label: "Advance Paid",
    align: "right",
    render: j => advanceAtIntake(j) <= 0
      ? <span style={{ fontSize: 12, color: "var(--text-muted)" }}>—</span>
      // Struck through once it has gone back. The figure stays on screen
      // because it is still true that the money was taken — what changed is
      // that the shop no longer holds it, and a row that just showed a smaller
      // number would hide that anything happened at all.
      : j.advanceRefundedOn
        ? <span title={`Advance refunded on ${fmtDate(j.advanceRefundedOn)}`} style={{ display: "inline-flex", alignItems: "center", gap: 5, justifyContent: "flex-end" }}>
            <span style={{ fontSize: 12, color: "var(--text-muted)", textDecoration: "line-through" }}>{rs(advanceAtIntake(j))}</span>
            <span style={{ fontSize: 9.5, fontWeight: 700, letterSpacing: "0.04em", padding: "1px 5px", borderRadius: 5, color: "#60a5fa", background: "rgba(96,165,250,0.10)", border: "1px solid rgba(96,165,250,0.30)" }}>REFUNDED</span>
          </span>
        : <span style={{ fontSize: 12, fontWeight: 600, color: "#4ade80" }}>{rs(advanceAtIntake(j))}</span>,
    // The refunded ones no longer count towards money the shop is holding.
    sum: j => (j.advanceRefundedOn ? 0 : advanceAtIntake(j)),
  },
  balance: {
    sortOn: j => (cashReturnOf(j) > 0 ? -cashReturnOf(j) : isNotCharged(j) ? 0 : jobBalance(j)),
    label: "Balance",
    align: "right",
    render: j => {
      const back = cashReturnOf(j);
      if (back > 0) {
        return (
          <span style={{ fontSize: 12.5, fontWeight: 700, color: "#60a5fa", fontFamily: "'Plus Jakarta Sans', sans-serif" }}>
            ({rs(back)})
          </span>
        );
      }
      const badge = outcomeBadge(j);
      if (badge) {
        // A returned or free-of-charge job is not owed anything, so the number
        // is the wrong thing to print. What IS still outstanding is an advance
        // the shop is holding for work it is not doing — which is money owed
        // the other way, and the one fact this row was not saying.
        const owedBack = j.advancePaid > 0 && !j.advanceRefundedOn ? j.advancePaid : 0;
        return (
          <div style={{ display: "flex", flexDirection: "column", alignItems: "flex-end", gap: 2 }}>
            {badge}
            {owedBack > 0 && (
              <span style={{ fontSize: 10.5, fontWeight: 700, color: "#fbbf24" }} title="Advance taken on a job that is not being charged for">
                {rs(owedBack)} to refund
              </span>
            )}
          </div>
        );
      }
      const b = jobBalance(j);
      const onCredit = j.settledOnCredit ?? 0;
      return (
        <div style={{ display: "flex", flexDirection: "column", alignItems: "flex-end", gap: 2 }}>
          <span style={{ fontSize: 12.5, fontWeight: 600, color: b > 0 ? "#f87171" : "#4ade80" }}>{rs(b)}</span>
          {onCredit > 0 && (
            <span style={{ fontSize: 10.5, fontWeight: 700, color: "#4ade80" }} title={`${rs(onCredit)} paid on the credit account since handover`}>
              {b > 0 ? `${rs(onCredit)} paid on credit` : "Settled on credit"}
            </span>
          )}
        </div>
      );
    },
    // A return owes nothing, so it contributes nothing to the column total.
    // Left in as a plain subtraction it contributed MINUS the advance, quietly
    // reducing the outstanding figure for the whole shop.
    sum: j => (cashReturnOf(j) > 0 ? -cashReturnOf(j) : isNotCharged(j) ? 0 : jobBalance(j)),
  },
  estCompletion: { sortOn: j => j.estimatedCompletion, label: "Est. Completion", render: j => <DueDate job={j} /> },
  /** Quote with the date it is promised for — one column, two lines. */
  costDue: {
    sortOn: j => j.estimatedCost,
    label: "Est. Cost / Due",
    align: "right",
    render: j => (
      <>
        <p style={plain}>{rs(j.estimatedCost)}</p>
        <p style={{ marginTop: 2 }}><DueDate job={j} /></p>
      </>
    ),
    sum: j => j.estimatedCost,
  },
  /** Same pairing for a finished job, where estimatedCost is the final charge. */
  quotedDue: {
    sortOn: j => j.originalEstimate ?? j.estimatedCost,
    label: "Estimated Cost / Due",
    align: "right",
    sum: j => j.originalEstimate ?? j.estimatedCost,
    render: j => (
      <>
        <p style={plain}>{rs(j.originalEstimate ?? j.estimatedCost)}</p>
        <p style={{ marginTop: 2 }}><DueDate job={j} /></p>
      </>
    ),
  },
  created: { sortOn: j => j.createdAt, label: "Registered", render: j => <span style={muted}>{fmtDate(j.createdAt)}</span> },
  started: { sortOn: j => j.startedAt, label: "Started", render: j => <span style={muted}>{fmtDate(j.startedAt)}</span> },
  paused: {
    sortOn: j => j.pausedAt,
    label: "On Hold Since",
    render: j => (
      <>
        <span style={muted}>{fmtDate(j.pausedAt)}</span>
        {j.pauseReason && (
          <p style={{ fontSize: 10.5, color: "var(--text-muted)", marginTop: 3, maxWidth: 190, lineHeight: 1.35 }}>
            {j.pauseReason}
          </p>
        )}
      </>
    ),
  },
  // Only ever shows the "waiting" flag for a job still sitting on the shelf
  // (status Completed) — an Issued/Delivered row uses this same column
  // definition too, and has nothing to wait for any more.
  completed: {
    sortOn: j => j.completedAt,
    label: "Completed",
    render: j => {
      const days = daysWaiting(j);
      return (
        <>
          <span style={muted}>{fmtDate(j.completedAt)}</span>
          {j.status === "Completed" && days >= 7 && (
            <p style={{ fontSize: 10.5, fontWeight: 700, color: "#f87171", marginTop: 2 }}>Waiting {days}d</p>
          )}
        </>
      );
    },
  },
  issued: { sortOn: j => j.handover?.handedOverAt, label: "Issued On", render: j => <span style={muted}>{fmtDate(j.handover?.handedOverAt)}</span> },
  // What the shop actually paid for parts on this job — quantity × catalog
  // cost price, summed over its approved/issued part requests (Pending and
  // Rejected ones aren't real cost yet). The info icon opens the line-item
  // breakdown rather than cramming it into the cell.
  partsCost: { label: "Parts Cost", align: "right", render: j => <PartsCostCell job={j} /> },
  // Parts, labour and any outside-workshop charge, stacked — see JobCostCell.
  jobCost: { label: "Repair Cost", align: "right", render: j => <JobCostCell job={j} /> },
};

/** Columns per shop-facing view. Anything not listed falls back to DEFAULT_COLS
 *  (which is what the "All Jobs" tab uses, since it has no entry of its own). */
const DEFAULT_COLS: ColId[] = ["jobId", "customer", "deviceIssue", "technician", "status", "priority", "costDue", "advance", "balance", "partsCost", "created"];

const VIEW_COLUMNS: Partial<Record<RepairView, ColId[]>> = {
  "New":         ["jobId", "customer", "deviceIssue", "technician", "status", "priority", "costDue", "advance", "balance", "created"],
  "Not Started": ["jobId", "customer", "deviceIssue", "technician", "status", "priority", "costDue", "advance", "balance", "created"],
  "Started":     ["jobId", "customer", "deviceIssue", "technician", "status", "costDue", "created", "started"],
  "Pending":     ["jobId", "customer", "deviceIssue", "technician", "status", "costDue", "created", "started", "paused"],
  "Non-Issued":  ["jobId", "customer", "deviceIssue", "technician", "status", "quotedDue", "advance", "finalBill", "paidAmount", "balance", "jobCost", "created", "started", "completed"],
  "Issued":      ["jobId", "customer", "deviceIssue", "technician", "status", "quotedDue", "advance", "finalBill", "paidAmount", "balance", "jobCost", "created", "started", "completed", "issued"],
};

// Pixel widths per column, used only where a totals footer needs a second,
// separately-scrolling table to line up with the header/body table above it
// (see the "fixed to the bottom" footer below) — table-layout: auto sizes
// each table's columns from its own content alone, so two auto tables never
// match; fixed widths shared by both are what actually keeps them aligned.
const COL_WIDTHS: Record<ColId, number> = {
  jobId: 100, customer: 150, device: 140, deviceIssue: 190, issue: 140,
  technician: 110, status: 110, priority: 90,
  estCost: 110, quotedCost: 130, costDue: 130, quotedDue: 150,
  paidAmount: 120, finalBill: 110, advance: 120, balance: 110,
  estCompletion: 120, created: 110, started: 110, paused: 150,
  completed: 110, issued: 110, partsCost: 120, jobCost: 130,
};
const ACTION_COL_WIDTH = 90;


const labelSt: React.CSSProperties = {
  fontSize: 10, fontWeight: 700, color: "var(--text-muted)",
  letterSpacing: "0.08em", textTransform: "uppercase",
  display: "block", marginBottom: 5,
  fontFamily: "'Plus Jakarta Sans', sans-serif",
};

const inputSt: React.CSSProperties = {
  width: "100%", padding: "8px 10px", borderRadius: 8,
  border: "1px solid var(--border)", background: "var(--bg-primary)",
  color: "var(--text-primary)", fontSize: 12, outline: "none",
  fontFamily: "'Plus Jakarta Sans', sans-serif", boxSizing: "border-box",
};

const invTd: React.CSSProperties = {
  padding: "4px 7px", border: "1px solid #ccc", fontSize: 10.5, fontStyle: "italic",
};

const CANCEL_REASONS = [
  "Customer cancelled — changed mind",
  "Customer cancelled — no budget",
  "Parts unavailable",
  "Customer no-show",
  "Device beyond repair",
  "Duplicate entry",
  "Other",
];

// ─── Shared block ─────────────────────────────────────────────────────────────

function InfoBlock({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div style={{ background: "var(--bg-primary)", border: "1px solid var(--border)", borderRadius: 9, padding: "10px 12px" }}>
      <div style={{ fontSize: 10, fontWeight: 700, color: "var(--text-muted)", letterSpacing: "0.08em", textTransform: "uppercase", marginBottom: 5, fontFamily: "'Plus Jakarta Sans', sans-serif" }}>
        {label}
      </div>
      {children}
    </div>
  );
}

// ─── Parts Used ───────────────────────────────────────────────────────────────

function PartsUsedModal({ job, onClose }: { job: RepairJob; onClose: () => void }) {
  const { partRequests, parts } = useParts();
  const requests = partRequests.filter(r => r.jobId === job.id);
  const used = requests.filter(r => r.status === "Approved" || r.status === "Issued");
  const unresolved = requests.filter(r => r.status === "Pending" || r.status === "Rejected");
  const total = used.reduce((s, r) => s + requestUnitCost(r, parts) * r.quantity, 0);

  if (typeof document === "undefined") return null;
  return createPortal(
    <div
      style={{ position: "fixed", inset: 0, zIndex: 1010, background: "rgba(0,0,0,0.6)", backdropFilter: "blur(3px)", display: "flex", alignItems: "center", justifyContent: "center", padding: 20 }}
      onClick={e => { if (e.target === e.currentTarget) onClose(); }}
    >
      <div style={{ background: "var(--bg-card)", border: "1px solid var(--border)", borderRadius: 14, width: "min(440px, calc(100vw - 24px))", maxHeight: "80vh", overflow: "hidden", display: "flex", flexDirection: "column", boxShadow: "0 24px 64px rgba(0,0,0,0.55)" }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", padding: "12px 18px", borderBottom: "1px solid var(--border)", background: "var(--bg-secondary)", flexShrink: 0 }}>
          <div>
            <p style={{ fontSize: 13, fontWeight: 700, color: "var(--text-primary)" }}>Parts Used — {job.id}</p>
            <p style={{ fontSize: 11, color: "var(--text-muted)", marginTop: 2 }}>{[job.brand, job.model].filter(Boolean).join(" ") || "—"}</p>
          </div>
          <button onClick={onClose} style={{ width: 26, height: 26, borderRadius: 7, border: "1px solid var(--border)", background: "transparent", color: "var(--text-muted)", cursor: "pointer", display: "flex", alignItems: "center", justifyContent: "center", flexShrink: 0 }}>
            <X size={13} />
          </button>
        </div>

        <div style={{ padding: 16, overflowY: "auto", display: "flex", flexDirection: "column", gap: 12 }}>
          {used.length === 0 ? (
            <p style={{ fontSize: 12.5, color: "var(--text-muted)", textAlign: "center", padding: "16px 0" }}>No parts used on this job yet</p>
          ) : (
            <div style={{ borderRadius: 10, border: "1px solid var(--border)", overflow: "hidden" }}>
              <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 12.5 }}>
                <thead>
                  <tr style={{ background: "var(--bg-secondary)" }}>
                    <th style={{ textAlign: "left", padding: "7px 10px", fontSize: 10.5, color: "var(--text-muted)", textTransform: "uppercase", letterSpacing: "0.04em" }}>Part</th>
                    <th style={{ textAlign: "right", padding: "7px 10px", fontSize: 10.5, color: "var(--text-muted)", textTransform: "uppercase", letterSpacing: "0.04em" }}>Qty</th>
                    <th style={{ textAlign: "right", padding: "7px 10px", fontSize: 10.5, color: "var(--text-muted)", textTransform: "uppercase", letterSpacing: "0.04em" }}>Cost</th>
                  </tr>
                </thead>
                <tbody>
                  {used.map(r => {
                    const part = parts.find(p => p.sku === r.partSku);
                    const lineCost = requestUnitCost(r, parts) * r.quantity;
                    return (
                      <tr key={r.id} style={{ borderTop: "1px solid var(--border)" }}>
                        <td style={{ padding: "7px 10px", color: "var(--text-primary)" }}>
                          {r.partName}
                          <div style={{ fontSize: 10.5, color: "var(--text-muted)", fontFamily: "monospace", marginTop: 1 }}>{r.partSku}</div>
                        </td>
                        <td style={{ padding: "7px 10px", textAlign: "right", color: "var(--text-secondary)" }}>{r.quantity}</td>
                        <td style={{ padding: "7px 10px", textAlign: "right", fontWeight: 600, color: "var(--text-primary)" }}>{rs(lineCost)}</td>
                      </tr>
                    );
                  })}
                </tbody>
                <tfoot>
                  <tr style={{ borderTop: "1px solid var(--border)", background: "var(--bg-secondary)" }}>
                    <td colSpan={2} style={{ padding: "7px 10px", fontWeight: 700, color: "var(--text-primary)" }}>Total</td>
                    <td style={{ padding: "7px 10px", textAlign: "right", fontWeight: 700, color: "var(--text-primary)" }}>{rs(total)}</td>
                  </tr>
                </tfoot>
              </table>
            </div>
          )}
          {unresolved.length > 0 && (
            <p style={{ fontSize: 11.5, color: "var(--text-muted)" }}>
              +{unresolved.length} {unresolved.length === 1 ? "request" : "requests"} not yet resolved (pending/rejected — not counted in cost)
            </p>
          )}
        </div>
      </div>
    </div>,
    document.body
  );
}

/**
 * What the job cost the shop, both halves in one column.
 *
 * Parts and labour are the two things a repair charge has to cover, and they
 * are only useful next to each other — a Rs. 15,826 parts line means nothing
 * until you can see the Rs. 1,000 of labour beside it and compare the pair
 * against the Final Bill a few columns over.
 */
function JobCostCell({ job }: { job: RepairJob }) {
  const { partRequests, parts } = useParts();
  const { agentCosts } = useRepair();
  const [open, setOpen] = useState(false);

  const requests = partRequests.filter(r => r.jobId === job.id);
  const used = requests.filter(r => r.status === "Approved" || r.status === "Issued");
  const partsCost = used.reduce((s, r) => s + requestUnitCost(r, parts) * r.quantity, 0);
  // Only what the technician actually entered. Jobs finished before labour was
  // recorded show a dash rather than a zero, which would read as "free".
  const labour = job.labourCost;
  /**
   * What an outside workshop charged for this repair.
   *
   * Absent unless the device actually went out, so a repair done entirely
   * in-house shows two lines rather than three with a zero on the end. Money
   * paid to an agent is a cost of the repair exactly the way a screen is —
   * it just leaves by a different door, and it used to leave unrecorded.
   */
  const agent = agentCosts[job.id];

  const row = (label: string, value: React.ReactNode) => (
    <div style={{ display: "flex", alignItems: "center", justifyContent: "flex-end", gap: 6, whiteSpace: "nowrap" }}>
      <span style={{ fontSize: 10.5, color: "var(--text-muted)" }}>{label}</span>
      {value}
    </div>
  );

  if (requests.length === 0 && labour === undefined && agent === undefined) {
    return <span style={{ fontSize: 12, color: "var(--text-muted)" }}>—</span>;
  }

  return (
    <>
      <div style={{ display: "flex", flexDirection: "column", gap: 2 }}>
        {row("Parts", (
          <span style={{ display: "flex", alignItems: "center", gap: 4 }}>
            <span style={plain}>{requests.length === 0 ? "—" : rs(partsCost)}</span>
            {requests.length > 0 && (
              <button
                onClick={() => setOpen(true)}
                title="View parts used"
                style={{ background: "none", border: "none", cursor: "pointer", color: "var(--text-muted)", padding: 0, display: "flex", alignItems: "center" }}
              >
                <Info size={12} />
              </button>
            )}
          </span>
        ))}
        {row("Labour", (
          <span
            style={{ ...plain, color: labour === undefined ? "var(--text-muted)" : "var(--text-primary)" }}
            title={labour === undefined ? "Finished before labour was recorded" : undefined}
          >
            {labour === undefined ? "—" : rs(labour)}
          </span>
        ))}
        {agent !== undefined && row("Agent", (
          <span style={{ ...plain, color: "#a78bfa" }} title="Charged by the outside workshop this device was sent to">
            {rs(agent)}
          </span>
        ))}
      </div>
      {open && <PartsUsedModal job={job} onClose={() => setOpen(false)} />}
    </>
  );
}

function PartsCostCell({ job }: { job: RepairJob }) {
  const { partRequests, parts } = useParts();
  const [open, setOpen] = useState(false);
  const requests = partRequests.filter(r => r.jobId === job.id);
  const used = requests.filter(r => r.status === "Approved" || r.status === "Issued");
  const cost = used.reduce((s, r) => s + requestUnitCost(r, parts) * r.quantity, 0);

  if (requests.length === 0) return <span style={{ fontSize: 12, color: "var(--text-muted)" }}>—</span>;

  return (
    <>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "flex-end", gap: 5 }}>
        <span style={plain}>{rs(cost)}</span>
        <button
          onClick={() => setOpen(true)}
          title="View parts used"
          style={{ background: "none", border: "none", cursor: "pointer", color: "var(--text-muted)", padding: 2, display: "flex", alignItems: "center" }}
        >
          <Info size={13} />
        </button>
      </div>
      {open && <PartsUsedModal job={job} onClose={() => setOpen(false)} />}
    </>
  );
}

// ─── Intake Slip Modal ────────────────────────────────────────────────────────

function IntakeSlipModal({ job, onClose }: { job: RepairJob; onClose: () => void }) {
  const slipRef = useRef<HTMLDivElement>(null);
  const { dealers } = useRepair();
  // Mano Mobile's own jobs print as the job-card slip (with signature); external-dealer
  // jobs print as a SALES INVOICE that bills the dealer — but once a job has actually
  // been handed to whoever collected it, that document is stale: the thing worth
  // reprinting from here on is the Job Issue Invoice, in-house or dealer alike.
  const isManoMobile = isInHouseDealer(dealers, job);
  const isIssued = job.status === "Delivered";
  const useInvoiceFormat = !isManoMobile && !isIssued;

  const handlePrint = () => {
    if (!slipRef.current) return;
    const el = document.createElement("div");
    el.id = "__slip__";
    el.innerHTML = slipRef.current.outerHTML;
    document.body.appendChild(el);
    const st = document.createElement("style");
    st.id = "__slip_style__";
    const pageRule = isIssued
      ? "size: A4 portrait; margin: 15mm;"
      : useInvoiceFormat
        ? "size: A5 landscape; margin: 0;" // matches DealerInvoicePrintable's own page CSS
        : "size: A5 landscape; margin: 0;";
    st.textContent = `
      @page { ${pageRule} }
      #__slip__ { display: none; }
      @media print {
        body { visibility: hidden; }
        /* absolute, not fixed — a fixed element doesn't flow across printed
           pages, so a dealer invoice long enough to need a second sheet would
           get pinned to the first and clipped there. */
        #__slip__ { display: block !important; visibility: visible; position: absolute; top: 0; left: 0; width: 100%; }
        #__slip__ * { visibility: visible; }
      }
    `;
    document.head.appendChild(st);
    window.print();
    setTimeout(() => {
      document.getElementById("__slip__")?.remove();
      document.getElementById("__slip_style__")?.remove();
    }, 500);
  };

  const receiptTitle = `${jobLabel(job)} Job Receipt`;
  const fmtSlipDate = (s?: string) => s ? new Date(s).toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric" }) : "—";

  // No invoice number or discount survives on the job itself once it's been
  // delivered — those only ever existed in the moment IssueJobModal collected
  // them, and neither is persisted anywhere. This reprint is a best-effort
  // reconstruction from what the job record actually still has.
  const paidTotal = job.handover?.balanceSettled ?? job.advancePaid;
  const issuedInvoiceData: IssueInvoiceData = {
    job,
    name: job.customerName,
    phone: job.phone,
    nic: "",
    email: job.customerEmail ?? "",
    imei: job.imei ?? "",
    discount: 0,
    paidAmount: paidTotal,
    dueAmount: Math.max(0, job.estimatedCost - paidTotal),
    isCredit: job.estimatedCost > paidTotal,
    adminApprover: "",
    warranty: job.jobWarranty ?? "",
    invoiceNo: job.id,
    createdAt: docDate(job.handover?.handedOverAt ?? job.completedAt ?? job.createdAt),
  };

  if (typeof document === "undefined") return null;
  return createPortal(
    <div style={{ position: "fixed", inset: 0, zIndex: 1010, background: "rgba(0,0,0,0.7)", backdropFilter: "blur(4px)", display: "flex", alignItems: "center", justifyContent: "center", padding: 20 }}
      onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div style={{ background: "var(--bg-card)", border: "1px solid var(--border)", borderRadius: 14, width: "min(900px, calc(100vw - 24px))", maxHeight: "90vh", display: "flex", flexDirection: "column", overflow: "hidden", boxShadow: "0 24px 64px rgba(0,0,0,0.55)" }}>

        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", padding: "12px 18px", borderBottom: "1px solid var(--border)", background: "var(--bg-secondary)", flexShrink: 0 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
            <FileText size={15} color="var(--accent)" />
            <p style={{ fontSize: 13, fontWeight: 700, color: "var(--text-primary)", fontFamily: "'Plus Jakarta Sans', sans-serif" }}>
              {isIssued ? "Job Issue Invoice" : useInvoiceFormat ? "Sales Invoice" : receiptTitle} — {job.id}
            </p>
          </div>
          <div style={{ display: "flex", gap: 8 }}>
            <button onClick={handlePrint} style={{ display: "flex", alignItems: "center", gap: 5, padding: "6px 14px", borderRadius: 7, fontSize: 11, fontWeight: 600, border: "1px solid var(--accent)", background: "var(--accent)", color: "var(--accent-fg)", cursor: "pointer", fontFamily: "'Plus Jakarta Sans', sans-serif" }}>
              <Printer size={12} /> Print Slip
            </button>
            <button onClick={onClose} style={{ width: 28, height: 28, borderRadius: 7, border: "1px solid var(--border)", background: "transparent", color: "var(--text-muted)", cursor: "pointer", display: "flex", alignItems: "center", justifyContent: "center" }}>
              <X size={14} />
            </button>
          </div>
        </div>

        <div style={{ overflowX: "auto", overflowY: "auto", padding: 20 }}>
          {isIssued ? (
            <JobIssuePrintable ref={slipRef} data={issuedInvoiceData} />
          ) : useInvoiceFormat ? (
            <SalesInvoiceSlip ref={slipRef} job={job} fmtSlipDate={fmtSlipDate} />
          ) : (
            <JobReceiptPrintable ref={slipRef} job={job} title={receiptTitle} />
          )}
        </div>
      </div>
    </div>,
    document.body
  );
}

// ─── Mano Mobile Sales-Invoice slip (single job) ──────────────────────────────

const SalesInvoiceSlip = forwardRef<HTMLDivElement, { job: RepairJob; fmtSlipDate: (s?: string) => string }>(
  function SalesInvoiceSlip({ job, fmtSlipDate }, ref) {
    const { dealers } = useRepair();
    const dealerRecord = findDealer(dealers, job);
    const dealerName = dealerRecord?.name || job.dealer || IN_HOUSE_DEALER;
    const balance = Math.max(0, job.estimatedCost - job.advancePaid);
    const issuedDate = job.handover?.handedOverAt ?? job.completedAt ?? job.createdAt;

    const line: InvoiceRepairLine = {
      id: job.id,
      dealer: dealerName,
      customerName: job.customerName,
      dealerJobNo: job.dealerJobNo,
      brand: job.brand,
      model: job.model,
      imei: job.imei ?? "",
      issue: job.issue,
      technician: job.technician,
      techRemarks: job.techRemarks,
      warranty: job.jobWarranty || "NO WARRANTY",
      advance: job.advancePaid,
      unitPrice: job.estimatedCost,
      discount: 0,
      cashReturnAmount: job.completionType === "Cash Return" ? (job.cashReturnAmount ?? 0) : 0,
    };

    return (
      <DealerInvoicePrintable
        ref={ref}
        invoiceNo={job.id}
        createdAt={fmtSlipDate(issuedDate)}
        dealerName={dealerName}
        dealerAddress={dealerRecord?.address}
        dealerContact={dealerRecord?.contact}
        dealerId={dealerRecord?.id ?? null}
        linkInvoice={false}
        repairs={[line]}
        paidAmount={job.advancePaid}
        dueAmount={balance}
      />
    );
  },
);

// ─── Cancel Job Modal ─────────────────────────────────────────────────────────

function CancelJobModal({ job, onClose, onCancel }: {
  job: RepairJob;
  onClose: () => void;
  onCancel: (reason: string) => void;
}) {
  const [reason, setReason] = useState("");
  const [custom, setCustom] = useState("");

  // Only an admin cashier can open this modal on a finished job, so reaching
  // here in one of these states means an override is happening. It gets its own
  // warning: the ordinary one talks about refunding an advance, which is not
  // the risk when the customer already has the phone.
  const isOverride = ["Completed", "Delivered"].includes(job.status);

  const finalReason = reason === "Other" ? custom.trim() : reason;
  const canSubmit = reason !== "" && (reason !== "Other" || custom.trim() !== "");

  return createPortal(
    <div style={{ position: "fixed", inset: 0, zIndex: 1010, background: "rgba(0,0,0,0.65)", backdropFilter: "blur(4px)", display: "flex", alignItems: "center", justifyContent: "center" }}
      onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div style={{ background: "var(--bg-card)", border: "1px solid rgba(248,113,113,0.3)", borderRadius: 14, width: "min(480px, calc(100vw - 24px))", boxShadow: "0 24px 64px rgba(0,0,0,0.55)", display: "flex", flexDirection: "column", overflow: "hidden" }}>

        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", padding: "14px 18px", borderBottom: "1px solid var(--border)", background: "var(--bg-secondary)" }}>
          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
            <div style={{ width: 30, height: 30, borderRadius: 8, background: "rgba(248,113,113,0.1)", border: "1px solid rgba(248,113,113,0.3)", display: "flex", alignItems: "center", justifyContent: "center" }}>
              <Ban size={14} color="#f87171" />
            </div>
            <div>
              <p style={{ fontSize: 13, fontWeight: 700, color: "var(--text-primary)", fontFamily: "'Plus Jakarta Sans', sans-serif" }}>Cancel Job</p>
              <p style={{ fontSize: 11, color: "var(--text-muted)", fontFamily: "'Plus Jakarta Sans', sans-serif" }}>{job.id} · {job.brand} {job.model} · {job.customerName}</p>
            </div>
          </div>
          <button onClick={onClose} style={{ width: 28, height: 28, borderRadius: 7, border: "1px solid var(--border)", background: "transparent", color: "var(--text-muted)", cursor: "pointer", display: "flex", alignItems: "center", justifyContent: "center" }}>
            <X size={14} />
          </button>
        </div>

        <div style={{ padding: "18px 18px", display: "flex", flexDirection: "column", gap: 14 }}>
          {isOverride && (
            <div style={{ padding: "12px 14px", borderRadius: 10, background: "rgba(251,191,36,0.08)", border: "1px solid rgba(251,191,36,0.4)" }}>
              <p style={{ fontSize: 12, color: "var(--text-secondary)", fontFamily: "'Plus Jakarta Sans', sans-serif", lineHeight: 1.55 }}>
                <strong style={{ color: "#fbbf24" }}>This job is already {job.status.toLowerCase()}.</strong>{" "}
                {job.status === "Delivered"
                  ? "The device has been handed over and the takings recorded against it. Cancelling now does not reverse either — settle the money and get the phone back separately."
                  : "The repair has been done and its parts and labour are already costed against it. Cancelling now does not put the parts back on the shelf."}
              </p>
            </div>
          )}

          <div style={{ padding: "12px 14px", borderRadius: 10, background: "rgba(248,113,113,0.06)", border: "1px solid rgba(248,113,113,0.2)" }}>
            <p style={{ fontSize: 12, color: "#f87171", fontFamily: "'Plus Jakarta Sans', sans-serif", lineHeight: 1.5 }}>
              ⚠ This action will permanently cancel the job. If an advance was paid, ensure it is refunded and recorded separately.
            </p>
          </div>

          <div>
            <label style={labelSt}>Cancellation Reason *</label>
            <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
              {CANCEL_REASONS.map(r => (
                <label key={r} style={{ display: "flex", alignItems: "center", gap: 8, padding: "8px 12px", borderRadius: 8, border: `1px solid ${reason === r ? "rgba(248,113,113,0.4)" : "var(--border)"}`, background: reason === r ? "rgba(248,113,113,0.06)" : "transparent", cursor: "pointer", transition: "all 0.15s" }}>
                  <div style={{ width: 14, height: 14, borderRadius: "50%", border: `2px solid ${reason === r ? "#f87171" : "var(--border)"}`, background: reason === r ? "#f87171" : "transparent", flexShrink: 0, display: "flex", alignItems: "center", justifyContent: "center" }}>
                    {reason === r && <div style={{ width: 5, height: 5, borderRadius: "50%", background: "#fff" }} />}
                  </div>
                  <span onClick={() => setReason(r)} style={{ fontSize: 12.5, color: reason === r ? "#f87171" : "var(--text-secondary)", fontFamily: "'Plus Jakarta Sans', sans-serif", fontWeight: reason === r ? 600 : 400 }}>{r}</span>
                </label>
              ))}
            </div>
          </div>

          {reason === "Other" && (
            <div>
              <label style={labelSt}>Custom Reason</label>
              <textarea value={custom} onChange={e => setCustom(e.target.value)} placeholder="Describe the reason for cancellation..."
                style={{ ...inputSt, resize: "vertical", minHeight: 72 }} />
            </div>
          )}
        </div>

        <div style={{ display: "flex", justifyContent: "flex-end", gap: 8, padding: "12px 18px", borderTop: "1px solid var(--border)", background: "var(--bg-secondary)" }}>
          <button onClick={onClose} style={{ padding: "8px 18px", borderRadius: 8, fontSize: 12, fontWeight: 600, border: "1px solid var(--border)", background: "transparent", color: "var(--text-secondary)", cursor: "pointer", fontFamily: "'Plus Jakarta Sans', sans-serif" }}>
            Keep Job
          </button>
          <button onClick={() => canSubmit && onCancel(finalReason)} disabled={!canSubmit}
            style={{ display: "flex", alignItems: "center", gap: 6, padding: "8px 18px", borderRadius: 8, fontSize: 12, fontWeight: 600, border: "1px solid #f87171", background: "#f87171", color: "#fff", cursor: canSubmit ? "pointer" : "not-allowed", opacity: canSubmit ? 1 : 0.45, fontFamily: "'Plus Jakarta Sans', sans-serif" }}>
            <Ban size={12} /> Cancel Job
          </button>
        </div>
      </div>
    </div>,
    document.body
  );
}

// ─── Pickup Confirm Modal ─────────────────────────────────────────────────────

function PickupModal({ job, onClose, onConfirm }: {
  job: RepairJob;
  onClose: () => void;
  onConfirm: (paidNow: number) => void;
}) {
  const balance = job.estimatedCost - job.advancePaid;
  const [paidNow, setPaidNow] = useState(balance.toString());
  const [idVerified, setIdVerified] = useState(false);
  const effectivePaid = parseFloat(paidNow) || 0;
  const remaining = Math.max(0, balance - effectivePaid);
  const canConfirm = idVerified && effectivePaid >= balance;

  return createPortal(
    <div style={{ position: "fixed", inset: 0, zIndex: 1010, background: "rgba(0,0,0,0.65)", backdropFilter: "blur(4px)", display: "flex", alignItems: "center", justifyContent: "center" }}
      onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div style={{ background: "var(--bg-card)", border: "1px solid rgba(167,139,250,0.3)", borderRadius: 14, width: "min(480px, calc(100vw - 24px))", boxShadow: "0 24px 64px rgba(0,0,0,0.55)", display: "flex", flexDirection: "column", overflow: "hidden" }}>

        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", padding: "14px 18px", borderBottom: "1px solid var(--border)", background: "var(--bg-secondary)" }}>
          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
            <div style={{ width: 30, height: 30, borderRadius: 8, background: "rgba(167,139,250,0.1)", border: "1px solid rgba(167,139,250,0.3)", display: "flex", alignItems: "center", justifyContent: "center" }}>
              <Truck size={14} color="#a78bfa" />
            </div>
            <div>
              <p style={{ fontSize: 13, fontWeight: 700, color: "var(--text-primary)", fontFamily: "'Plus Jakarta Sans', sans-serif" }}>Device Pickup</p>
              <p style={{ fontSize: 11, color: "var(--text-muted)", fontFamily: "'Plus Jakarta Sans', sans-serif" }}>{job.id} · {job.brand} {job.model}</p>
            </div>
          </div>
          <button onClick={onClose} style={{ width: 28, height: 28, borderRadius: 7, border: "1px solid var(--border)", background: "transparent", color: "var(--text-muted)", cursor: "pointer", display: "flex", alignItems: "center", justifyContent: "center" }}>
            <X size={14} />
          </button>
        </div>

        <div style={{ padding: "18px", display: "flex", flexDirection: "column", gap: 14 }}>

          {/* Customer summary */}
          <div style={{ background: "var(--bg-primary)", border: "1px solid var(--border)", borderRadius: 10, padding: "12px 14px" }}>
            <p style={{ fontSize: 10, fontWeight: 700, color: "var(--text-muted)", letterSpacing: "0.08em", textTransform: "uppercase", fontFamily: "'Plus Jakarta Sans', sans-serif", marginBottom: 8 }}>Customer</p>
            <div style={{ display: "flex", justifyContent: "space-between" }}>
              <div>
                <p style={{ fontSize: 13, fontWeight: 700, color: "var(--text-primary)", fontFamily: "'Plus Jakarta Sans', sans-serif" }}>{job.customerName}</p>
                <p style={{ fontSize: 12, color: "var(--text-secondary)", fontFamily: "'Plus Jakarta Sans', sans-serif" }}>{job.phone}</p>
              </div>
              <div style={{ textAlign: "right" }}>
                <p style={{ fontSize: 12, color: "var(--text-secondary)" }}>{job.brand} {job.model}</p>
                {job.jobWarranty && <p style={{ fontSize: 11, color: "#4ade80", fontWeight: 600 }}>{job.jobWarranty}</p>}
              </div>
            </div>
          </div>

          {/* Balance */}
          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: 10 }}>
            {[
              { label: "Total Cost", value: `Rs. ${job.estimatedCost.toLocaleString()}`, color: "var(--text-primary)" },
              { label: "Advance Paid", value: `Rs. ${job.advancePaid.toLocaleString()}`, color: "#4ade80" },
              { label: "Balance Due", value: `Rs. ${balance.toLocaleString()}`, color: balance > 0 ? "#f87171" : "#4ade80" },
            ].map(({ label, value, color }) => (
              <div key={label} style={{ background: "var(--bg-primary)", border: "1px solid var(--border)", borderRadius: 9, padding: "10px 12px", textAlign: "center" }}>
                <p style={{ fontSize: 10, color: "var(--text-muted)", fontWeight: 600, letterSpacing: "0.06em", textTransform: "uppercase", marginBottom: 5, fontFamily: "'Plus Jakarta Sans', sans-serif" }}>{label}</p>
                <p style={{ fontSize: 13, fontWeight: 700, color, fontFamily: "'Plus Jakarta Sans', sans-serif" }}>{value}</p>
              </div>
            ))}
          </div>

          {balance > 0 && (
            <div>
              <label style={labelSt}>Amount Collected Now (Rs.)</label>
              <input type="number" min={0} value={paidNow} onChange={e => setPaidNow(e.target.value)} style={inputSt} />
              {remaining > 0 && (
                <p style={{ fontSize: 11, color: "#fbbf24", marginTop: 5, fontFamily: "'Plus Jakarta Sans', sans-serif" }}>
                  ⚠ Remaining due: Rs. {remaining.toLocaleString()} — this will become a credit balance.
                </p>
              )}
            </div>
          )}

          {/* ID verification */}
          <label style={{ display: "flex", alignItems: "center", gap: 10, padding: "12px 14px", borderRadius: 10, border: `1px solid ${idVerified ? "rgba(74,222,128,0.3)" : "var(--border)"}`, background: idVerified ? "rgba(74,222,128,0.05)" : "var(--bg-primary)", cursor: "pointer", transition: "all 0.15s" }}>
            <div onClick={() => setIdVerified(v => !v)} style={{ width: 18, height: 18, borderRadius: 5, border: `2px solid ${idVerified ? "#4ade80" : "var(--border)"}`, background: idVerified ? "#4ade80" : "transparent", display: "flex", alignItems: "center", justifyContent: "center", flexShrink: 0, transition: "all 0.15s" }}>
              {idVerified && <span style={{ color: "#000", fontSize: 11, fontWeight: 700 }}>✓</span>}
            </div>
            <span style={{ fontSize: 12.5, color: idVerified ? "#4ade80" : "var(--text-secondary)", fontFamily: "'Plus Jakarta Sans', sans-serif", fontWeight: idVerified ? 600 : 400 }}>
              Customer identity verified — device handed over to rightful owner
            </span>
          </label>
        </div>

        <div style={{ display: "flex", justifyContent: "flex-end", gap: 8, padding: "12px 18px", borderTop: "1px solid var(--border)", background: "var(--bg-secondary)" }}>
          <button onClick={onClose} style={{ padding: "8px 18px", borderRadius: 8, fontSize: 12, fontWeight: 600, border: "1px solid var(--border)", background: "transparent", color: "var(--text-secondary)", cursor: "pointer", fontFamily: "'Plus Jakarta Sans', sans-serif" }}>
            Cancel
          </button>
          <button onClick={() => canConfirm && onConfirm(effectivePaid)} disabled={!canConfirm}
            style={{ display: "flex", alignItems: "center", gap: 6, padding: "8px 18px", borderRadius: 8, fontSize: 12, fontWeight: 600, border: "1px solid #a78bfa", background: "#a78bfa", color: "#fff", cursor: canConfirm ? "pointer" : "not-allowed", opacity: canConfirm ? 1 : 0.45, fontFamily: "'Plus Jakarta Sans', sans-serif" }}>
            <Truck size={12} /> Confirm Pickup
          </button>
        </div>
      </div>
    </div>,
    document.body
  );
}

// ─── Job Details Modal ────────────────────────────────────────────────────────

export function JobDetailsModal({ job, onClose, onFinishJob, onIssueJob, onCancelJob, onPickup, onPrintSlip, mayCancel = true, mayCancelAny = false, mayEdit = false, onSave, readOnly = false }: {
  job: RepairJob;
  onClose: () => void;
  onFinishJob?: () => void;
  onIssueJob?: () => void;
  onCancelJob?: () => void;
  /** The same window, for looking only — the technician bench opens it this
   *  way. No print, issue, finish, pickup, cancel, refund or Ctrl+E. */
  readOnly?: boolean;
  /** False when this cashier is not permitted to cancel. Separate from the
   *  component's own canCancel, which is about the job's status: one asks
   *  whether this job CAN be cancelled, the other whether this person MAY. */
  mayCancel?: boolean;
  /** True for an admin cashier, who may cancel a job at any stage — including
   *  one already completed or handed over. See canCancel below. */
  mayCancelAny?: boolean;
  /** May this person correct the booked-in details? Admin-cashier plus the
   *  "Correct job details" permission. Ctrl+E does nothing without it. */
  mayEdit?: boolean;
  onSave?: (patch: Partial<RepairJob>) => Promise<void> | void;
  onPickup?: () => void;
  onPrintSlip?: () => void;
}) {
  const isMobile = useIsMobile();
  const { dealers } = useRepair();
  const dealerRecord = findDealer(dealers, job);
  // The same roster intake and the bench read (profiles where role =
  // Technician), so a name picked here is always one their queue recognises.
  // Typed by hand it was not: a job assigned to "Wijaya kumar" belongs to
  // nobody, because a queue is jobs.filter(j => j.technician === me).
  const { technicians } = useTechnicians();
  // Who accepted, started, paused, sent it to an agent, finished and issued it
  // — from the status-change log, agent transfers and the handover record.
  const timeline = useJobTimeline(job);

  /**
   * Correcting what was booked in.
   *
   * Deliberately behind a keystroke rather than a button. This modal is opened
   * dozens of times a day to read a job — the customer is on the phone asking
   * where their device is — and a visible Edit button on a record the customer
   * signed invites a stray click into a field nobody meant to touch. Ctrl+E is
   * something you have to mean.
   *
   * The draft is separate from the job until Save, so abandoning an edit leaves
   * the record exactly as it was.
   */
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState<Partial<RepairJob>>({});
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);

  useEffect(() => {
    if (!mayEdit) return;
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "e") {
        // The browser has its own Ctrl+E on some platforms (search bar focus).
        e.preventDefault();
        setEditing(v => {
          if (v) { setDraft({}); setSaveError(null); }
          return !v;
        });
      }
      if (e.key === "Escape" && editing) { setEditing(false); setDraft({}); setSaveError(null); }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [mayEdit, editing]);

  const val = <K extends keyof RepairJob>(k: K): RepairJob[K] =>
    (k in draft ? draft[k] : job[k]) as RepairJob[K];
  const set = <K extends keyof RepairJob>(k: K, v: RepairJob[K]) =>
    setDraft(d => ({ ...d, [k]: v }));

  /**
   * The same pickers intake has, so correcting a device here offers the same
   * names as booking one in. Typed free, these fields drifted — "Samsung",
   * "SAMSUNG" and "Samsng" were three brands to every report that grouped by
   * one — and the model number, which intake resolves to a brand and model
   * from the reference table, was a bare box that resolved nothing.
   */
  const brands = useDeviceBrands();
  const { lookup: modelLookup, models: knownModels } = useDeviceModelLookup();
  const brandOptions = Array.from(new Set([...brands, String(val("brand") ?? "")].filter(Boolean))).sort();
  // Models for the brand in the box, so the list is the handful that apply
  // rather than every phone the shop has ever seen.
  const modelOptions = Array.from(new Set(
    knownModels
      .filter(m => !val("brand") || m.brand.toLowerCase() === String(val("brand")).toLowerCase())
      .map(m => m.model),
  )).sort();
  const modelNumberOptions = Array.from(new Set(knownModels.map(m => m.modelNumber))).sort();
  const setModelNumber = (raw: string) => {
    set("modelNumber", raw);
    // Recognised → brand and model answer themselves, as they do at intake.
    const hit = modelLookup.get(normaliseModelNumber(raw));
    if (hit) { set("brand", hit.brand); set("model", hit.model); }
  };

  const dirty = Object.keys(draft).length > 0;

  const commit = async () => {
    if (!onSave || !dirty) { setEditing(false); setDraft({}); return; }
    setSaving(true);
    setSaveError(null);
    try {
      await onSave(draft);
      setEditing(false);
      setDraft({});
    } catch (e) {
      setSaveError(e instanceof Error ? e.message : String(e));
    } finally {
      setSaving(false);
    }
  };

  /**
   * The same, as a dropdown.
   *
   * A value that is not in the list is kept as an option of its own. These
   * selects are bound to what a job was recorded with, and rosters change —
   * a technician leaves, a dealer is removed. Dropping the current value
   * because it is no longer on offer would silently blank the field and, on
   * save, quietly reassign somebody else's job.
   */
  const choice = (label: string, k: keyof RepairJob, options: { value: string; text: string }[], grow?: boolean) => {
    const shown = String(val(k) ?? "");
    if (shown && !options.some(o => o.value === shown)) {
      options = [{ value: shown, text: `${shown} (no longer listed)` }, ...options];
    }
    return (
      <div key={String(k)} style={grow ? { gridColumn: "1 / -1" } : undefined}>
        <label style={lab}>{label}</label>
        {editing ? (
          <select
            value={shown}
            onChange={e => set(k, e.target.value as RepairJob[typeof k])}
            style={{ ...fieldBox, width: "100%", boxSizing: "border-box", background: "var(--bg-primary)", borderColor: "var(--accent-glow)", cursor: "pointer", outline: "none" }}
          >
            <option value="">— none —</option>
            {options.map(o => <option key={o.value} value={o.value}>{o.text}</option>)}
          </select>
        ) : (
          <div style={{ ...readSt, color: shown ? "var(--text-primary)" : "var(--text-muted)" }}>
            {options.find(o => o.value === shown)?.text || shown || "—"}
          </div>
        )}
      </div>
    );
  };

  /**
   * The intake tick-lists, bound to receivedItems.
   *
   * These were four hard-coded checkboxes that were always disabled, always
   * unchecked, and connected to nothing — so an accessory handed in with the
   * device was never actually recorded here. They read from the job now, and
   * in edit mode they write to it.
   */
  const items: string[] = (val("receivedItems") as string[] | undefined) ?? [];
  const toggleItem = (item: string) =>
    set("receivedItems", (items.includes(item) ? items.filter(i => i !== item) : [...items, item]) as RepairJob["receivedItems"]);

  /**
   * The fault tick-list.
   *
   * There is no faults column — a job carries one free-text `issue`, and this
   * grid has always been "does the text mention this word". Editing keeps that
   * honest: ticking appends the fault name, unticking removes it, and the free
   * text stays the record. Anything else would need a schema change to hold
   * faults properly, which is a bigger decision than a checkbox.
   */
  const issueText = String(val("issue") ?? "");
  const hasFault = (f: string) => issueText.toLowerCase().includes(f.toLowerCase());
  const toggleFault = (f: string) => {
    if (hasFault(f)) {
      const cleaned = issueText
        .split(/\s*,\s*/)
        .filter(part => part.trim().toLowerCase() !== f.toLowerCase())
        .join(", ");
      set("issue", cleaned as RepairJob["issue"]);
    } else {
      set("issue", (issueText.trim() ? `${issueText.trim()}, ${f}` : f) as RepairJob["issue"]);
    }
  };

  /**
   * A field that reads as text until edit mode, then becomes an input.
   *
   * A function returning JSX, called inline — deliberately not a component.
   * Declared inside render, a component is a new type on every pass, so React
   * remounts it and the input loses focus after each keystroke.
   */
  const field = (label: string, k: keyof RepairJob, opts: { mono?: boolean; type?: string; grow?: boolean; kind?: "imei" | "phone" } = {}) => {
    const { mono, type = "text", grow, kind } = opts;
    const shown = val(k);
    // The two identifiers the shop mistypes most, given their rules here so no
    // caller has to repeat them.
    const warn = kind === "imei" ? imeiIssue(String(shown ?? ""))
      : kind === "phone" ? phoneIssue(String(shown ?? ""))
      : null;
    return (
      <div key={String(k)} style={grow ? { gridColumn: "1 / -1" } : undefined}>
        <label style={lab}>{label}</label>
        {editing ? (
          <input
            type={type}
            value={(shown as string | number | undefined) ?? ""}
            onChange={e => {
              const raw = e.target.value;
              const next = kind === "imei" ? cleanImei(raw)
                : kind === "phone" ? cleanPhone(raw)
                : type === "number" ? Number(raw)
                : raw;
              set(k, next as RepairJob[typeof k]);
            }}
            maxLength={kind === "imei" ? 15 : undefined}
            inputMode={kind === "imei" ? "numeric" : kind === "phone" ? "tel" : undefined}
            style={{
              ...fieldBox, width: "100%", boxSizing: "border-box",
              background: "var(--bg-primary)", borderColor: "var(--accent-glow)",
              fontFamily: mono ? "monospace" : "'Plus Jakarta Sans', sans-serif",
              outline: "none",
            }}
          />
        ) : (
          <div style={{ ...readSt, ...(mono ? { fontFamily: "monospace" } : null), color: (shown ?? "") === "" ? "var(--text-muted)" : "var(--text-primary)" }}>
            {(shown as string | number | undefined) || "—"}
          </div>
        )}
        {editing && <FieldWarning text={warn} />}
      </div>
    );
  };

  const sc      = statusConfig[job.status];
  const StatusIcon = sc.icon;
  // Finished means estimatedCost has become the final price and the quote
  // lives in originalEstimate. Before that there is one figure, the quote.
  const finished = job.status === "Completed" || job.status === "Delivered" || (!!job.completedAt && !!job.completionType);
  const quoted   = Number(val("originalEstimate") ?? val("estimatedCost") ?? 0);
  // Read through the draft so it moves while the two figures above it are
  // being corrected. Off the saved row it would contradict them.
  const balance = Number(val("estimatedCost") ?? 0) - Number(val("advancePaid") ?? 0) - (job.settledOnCredit ?? 0);

  // Outside-agent trips for this job (cancelled ones cost nothing). The cost
  // is what was charged once it came back, or the quote while it is still out.
  const agentTrips = timeline.transfers.filter(t => t.status !== "Cancelled");
  const agentCostTotal = agentTrips.reduce((s, t) => s + transferCost(t), 0);
  const agentMargin = (finished ? Number(val("estimatedCost") ?? 0) : quoted) - agentCostTotal;

  const d = new Date(job.createdAt);
  const dayName   = d.toLocaleDateString("en-US", { weekday: "long" });
  const monthName = d.toLocaleDateString("en-US", { month: "long" });

  const faultRows = [
    ["Display",   "Touch pad",   "Software",        "No signal",       "Mic fault",       "Speaker"],
    ["Key pad",   "Battery low", "Key stuck",       "Insert SIM",      "Earpiece fault",  "Water damage"],
    ["No power",  "Charging",    "Signal drop",     "Hands free mark", "Short"],
  ];

  /**
   * The label over a value. Tighter than the shared one, because this modal
   * puts thirty of them on screen at once and five pixels of air under each is
   * a third of a screen spent on nothing.
   */
  const lab: React.CSSProperties = { ...labelSt, fontSize: 9.5, letterSpacing: "0.07em", marginBottom: 2 };

  /**
   * A value being read and a value being edited are not the same thing.
   *
   * They shared one style, so a record nobody was editing rendered as thirty
   * input-shaped boxes: 34 pixels of bordered, filled surface drawn around a
   * dash. Most of the modal was chrome around nothing, and every box invited a
   * click that does nothing.
   *
   * Read is plain text under its label now. The border and the fill belong to
   * edit mode, where they carry the only meaning they ever had — this one you
   * can type into.
   */
  const readSt: React.CSSProperties = { fontSize: 13, lineHeight: 1.45, fontFamily: "'Plus Jakarta Sans', sans-serif", minHeight: 19, display: "flex", alignItems: "center", flexWrap: "wrap", wordBreak: "break-word" };

  const fieldBox: React.CSSProperties = { padding: "6px 10px", borderRadius: 8, border: "1px solid var(--border)", background: "var(--bg-secondary)", color: "var(--text-primary)", fontSize: 12.5, fontFamily: "'Plus Jakarta Sans', sans-serif", minHeight: 32, display: "flex", alignItems: "center" };
  const secHead: React.CSSProperties  = { fontSize: 10.5, fontWeight: 700, color: "var(--text-secondary)", letterSpacing: "0.09em", textTransform: "uppercase" as const, fontFamily: "'Plus Jakarta Sans', sans-serif" };

  /**
   * One subject of the record, on its own surface.
   *
   * The form was a single unbroken column of labelled boxes — nineteen of them
   * once Ctrl+E opened everything up — under two faint headings placed
   * somewhere in the middle of it. Nothing marked where the dealer's details
   * ended and the customer's began, so finding one field meant reading past
   * all the others, and the two modes did not even agree on the order.
   *
   * A card per subject with a two-column grid inside it, and the same shape
   * whether it is being read or edited: Ctrl+E now swaps boxes for inputs
   * where they stand instead of re-flowing the whole form under the cursor.
   *
   * `tint` is a hex literal, not a token — the head's wash and edge are built
   * by appending alpha to it, which a var() cannot carry.
   */
  const section = (icon: React.ReactNode, title: string, tint: string, children: React.ReactNode) => (
    <div style={{ border: "1px solid var(--border)", borderRadius: 12, overflow: "hidden" }}>
      <div style={{ display: "flex", alignItems: "center", gap: 8, padding: "6px 12px", background: "var(--bg-secondary)", borderBottom: "1px solid var(--border)" }}>
        <span style={{ width: 20, height: 20, borderRadius: 6, display: "flex", alignItems: "center", justifyContent: "center", flexShrink: 0, color: tint, background: `${tint}1a`, border: `1px solid ${tint}4d` }}>
          {icon}
        </span>
        <span style={secHead}>{title}</span>
      </div>
      <div style={{ padding: "11px 13px", display: "grid", gridTemplateColumns: isMobile ? "1fr" : "repeat(auto-fit, minmax(min(230px, 100%), 1fr))", gap: "11px 16px", alignItems: "start" }}>
        {children}
      </div>
    </div>
  );

  /** A row of tick-boxes laid on a grid, so three ragged rows read as one
   *  block instead of three lines of different lengths. */
  const tickGrid = (labels: string[], checked: (v: string) => boolean, toggle: (v: string) => void, cols: number) => (
    <div style={{ gridColumn: "1 / -1", display: "grid", gridTemplateColumns: `repeat(${isMobile ? 2 : cols}, minmax(0, 1fr))`, gap: "9px 12px" }}>
      {labels.map(item => (
        <label key={item} style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 12, color: checked(item) ? "var(--text-primary)" : "var(--text-secondary)", fontWeight: checked(item) ? 600 : 400, cursor: editing ? "pointer" : "default", fontFamily: "'Plus Jakarta Sans', sans-serif" }}>
          <input type="checkbox" checked={checked(item)} disabled={!editing} onChange={() => toggle(item)} style={{ accentColor: "var(--accent)", flexShrink: 0 }} />
          <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{item}</span>
        </label>
      ))}
    </div>
  );

  /**
   * Whether this job is at a stage that can still be called off.
   *
   * An ordinary cashier gets the safe rule: once the work is Completed or the
   * phone has been Delivered, cancelling it would contradict a repair that
   * happened and a device that left the shop.
   *
   * An admin cashier can cancel any job. Those cases are real — a handover
   * entered against the wrong job, a device returned the same afternoon, a
   * dealer job written off after the fact — and until now the only way to fix
   * one was to edit the database by hand. Already-Cancelled is still refused
   * for both, because there is nothing there to do.
   */
  const stageAllowsCancel = !["Completed", "Delivered", "Cancelled"].includes(job.status);
  const isOverride = mayCancelAny && !stageAllowsCancel && job.status !== "Cancelled";
  const canCancel = job.status !== "Cancelled" && (stageAllowsCancel || mayCancelAny);

  if (typeof document === "undefined") return null;
  return createPortal(
    <div style={{ position: "fixed", inset: 0, zIndex: 1000, background: "rgba(0,0,0,0.65)", backdropFilter: "blur(4px)", display: "flex", alignItems: "center", justifyContent: "center", padding: 20 }}
      onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div style={{ background: "var(--bg-card)", border: "1px solid var(--border)", borderRadius: 14, width: "100%", maxWidth: 1240, maxHeight: "calc(100vh - 40px)", display: "flex", flexDirection: "column", overflow: "hidden", boxShadow: "0 24px 64px rgba(0,0,0,0.55)" }}>

        {/* Header */}
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", padding: "11px 18px", borderBottom: "1px solid var(--border)", background: "var(--bg-secondary)", flexShrink: 0, flexWrap: isMobile ? "wrap" : undefined, gap: isMobile ? 8 : 0 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
            <span style={{ fontSize: 15, fontWeight: 700, color: "var(--accent)", fontFamily: "'Plus Jakarta Sans', sans-serif" }}>{job.id}</span>
            <span style={{ display: "inline-flex", alignItems: "center", gap: 4, padding: "3px 9px", borderRadius: 7, background: sc.bg, border: `1px solid ${sc.border}`, color: sc.color, fontSize: 11, fontWeight: 600, fontFamily: "'Plus Jakarta Sans', sans-serif" }}>
              <StatusIcon size={9} strokeWidth={2.5} />{jobLabel(job)}
            </span>
            <span style={{ fontSize: 11, fontWeight: 600, color: priorityColor[job.priority], fontFamily: "'Plus Jakarta Sans', sans-serif" }}>● {job.priority}</span>
          </div>
          <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: isMobile ? "wrap" : undefined, justifyContent: isMobile ? "flex-end" : undefined }}>
            {/* Hidden while editing. These act on the saved record — printing
                it, issuing it, cancelling it — and none of them would carry
                the draft with them, so offering them mid-edit is offering a
                way to lose the changes by accident. */}
            {!editing && !readOnly && (<>
            <button onClick={onPrintSlip} style={{ display: "flex", alignItems: "center", gap: 5, padding: "6px 12px", borderRadius: 7, fontSize: 11.5, fontWeight: 600, border: "1px solid var(--border)", background: "transparent", color: "var(--text-secondary)", cursor: "pointer", fontFamily: "'Plus Jakarta Sans', sans-serif" }}>
              <FileText size={11} strokeWidth={2} />{job.status === "Delivered" ? "Issue Invoice" : "Intake Slip"}
            </button>
            {job.status === "Non-Issued" && (
              <button onClick={onIssueJob} style={{ display: "flex", alignItems: "center", gap: 6, padding: "7px 14px", borderRadius: 8, fontSize: 12, fontWeight: 600, border: "1px solid #60a5fa", background: "#60a5fa", color: "#fff", cursor: "pointer", fontFamily: "'Plus Jakarta Sans', sans-serif" }}>
                <Send size={12} strokeWidth={2.2} />Issue Job
              </button>
            )}
            {job.status === "Pending" && (
              <button onClick={onFinishJob} style={{ display: "flex", alignItems: "center", gap: 6, padding: "7px 14px", borderRadius: 8, fontSize: 12, fontWeight: 600, border: "1px solid var(--accent)", background: "var(--accent)", color: "var(--accent-fg)", cursor: "pointer", fontFamily: "'Plus Jakarta Sans', sans-serif" }}>
                <CheckSquare size={12} strokeWidth={2.2} />Mark Finished
              </button>
            )}
            {job.status === "Completed" && (
              <button onClick={onPickup} style={{ display: "flex", alignItems: "center", gap: 6, padding: "7px 14px", borderRadius: 8, fontSize: 12, fontWeight: 600, border: "1px solid #a78bfa", background: "#a78bfa", color: "#fff", cursor: "pointer", fontFamily: "'Plus Jakarta Sans', sans-serif" }}>
                <Truck size={12} strokeWidth={2.2} />Confirm Pickup
              </button>
            )}
            {canCancel && mayCancel && (
              <button onClick={onCancelJob} title={isOverride ? `This job is ${job.status.toLowerCase()} — only an admin cashier can still cancel it` : undefined} style={{ display: "flex", alignItems: "center", gap: 5, padding: "6px 12px", borderRadius: 7, fontSize: 11.5, fontWeight: 600, border: "1px solid rgba(248,113,113,0.4)", background: "rgba(248,113,113,0.08)", color: "#f87171", cursor: "pointer", fontFamily: "'Plus Jakarta Sans', sans-serif" }}>
                <Ban size={11} />{isOverride ? "Cancel (override)" : "Cancel"}
              </button>
            )}
            </>)}
            {editing && (
              <>
                <button
                  onClick={() => { setEditing(false); setDraft({}); setSaveError(null); }}
                  style={{ padding: "6px 12px", borderRadius: 7, fontSize: 11.5, fontWeight: 600, border: "1px solid var(--border)", background: "transparent", color: "var(--text-secondary)", cursor: "pointer", fontFamily: "'Plus Jakarta Sans', sans-serif" }}
                >
                  Discard
                </button>
                <button
                  onClick={commit}
                  disabled={saving || !dirty}
                  style={{
                    display: "flex", alignItems: "center", gap: 5, padding: "6px 14px", borderRadius: 7,
                    fontSize: 11.5, fontWeight: 700, border: "1px solid var(--accent)",
                    background: "var(--accent)", color: "var(--accent-fg)",
                    cursor: saving || !dirty ? "not-allowed" : "pointer",
                    opacity: saving || !dirty ? 0.5 : 1,
                    fontFamily: "'Plus Jakarta Sans', sans-serif",
                  }}
                >
                  <Save size={11} />{saving ? "Saving…" : "Save changes"}
                </button>
              </>
            )}
            <button onClick={onClose} style={{ width: 28, height: 28, borderRadius: 7, border: "1px solid var(--border)", background: "transparent", color: "var(--text-muted)", cursor: "pointer", display: "flex", alignItems: "center", justifyContent: "center" }}>
              <X size={14} />
            </button>
          </div>
        </div>

        {/* The money that came in and, where it applies, the money that went
            back. Directly under the header because on a returned device it is
            the first thing anybody opening the job needs to know. */}
        <AdvanceRefundPanel job={job} mayRefund={mayCancelAny && !readOnly} />

        {/* On the bench the first question is how to get into the phone, so
            the screen lock sits at the top rather than in the Device card. */}
        {readOnly && (job.passcodeType || job.devicePasscode) && (
          <div style={{ padding: "12px 18px 0", flexShrink: 0 }}>
            <DeviceLock type={job.passcodeType} code={job.devicePasscode} />
          </div>
        )}

        {/* How to unlock it, and what it means once unlocked. Shown only to
            somebody who can actually do it — telling everyone else about a
            shortcut that does nothing is worse than saying nothing. */}
        {mayEdit && (
          <div style={{
            display: "flex", alignItems: "center", gap: 8, padding: "8px 20px",
            borderBottom: "1px solid var(--border)",
            background: editing ? "rgba(167,139,250,0.08)" : "var(--bg-secondary)",
          }}>
            <Pencil size={11} style={{ color: editing ? "var(--accent)" : "var(--text-muted)", flexShrink: 0 }} />
            <p style={{ fontSize: 11.5, color: editing ? "var(--accent)" : "var(--text-muted)", fontFamily: "'Plus Jakarta Sans', sans-serif", lineHeight: 1.5 }}>
              {editing
                ? "Editing the intake record. Esc or Ctrl+E to discard."
                : <>Press <strong>Ctrl+E</strong> to correct these details.</>}
            </p>
            {/* Nothing on screen distinguished a form being read from a form
                with unsaved work in it. The count is the difference between
                closing the modal and losing something. */}
            {editing && dirty && (
              <span style={{ fontSize: 10.5, fontWeight: 700, letterSpacing: "0.05em", padding: "2px 8px", borderRadius: 6, color: "var(--accent)", background: "rgba(167,139,250,0.12)", border: "1px solid rgba(167,139,250,0.35)", fontFamily: "'Plus Jakarta Sans', sans-serif", flexShrink: 0 }}>
                {Object.keys(draft).length} UNSAVED
              </span>
            )}
            {saveError && (
              <p style={{ fontSize: 11.5, color: "#f87171", marginLeft: "auto", fontFamily: "'Plus Jakarta Sans', sans-serif" }}>{saveError}</p>
            )}
          </div>
        )}

        {/* Body */}
        <div style={{ flex: 1, minHeight: 0, overflowY: "auto" }}>

          {/* Job detail */}
          <div style={{ padding: "14px 18px", display: "flex", flexDirection: "column", gap: 12 }}>

            {section(<Briefcase size={11} strokeWidth={2.4} />, "Job details", "#a78bfa", <>
              <div style={{ gridColumn: "1 / -1" }}>
                <label style={lab}>Dealer</label>
                {editing ? (
                  <select
                    value={String(val("dealerId") ?? "")}
                    onChange={e => {
                      const d = (dealers ?? []).find(x => String(x.id) === e.target.value);
                      // Both, together. The name is what gets printed on slips
                      // and the id is what everything else joins on; changing
                      // one without the other leaves a job that says one dealer
                      // and reports as another.
                      setDraft(prev => ({ ...prev, dealerId: d ? Number(d.id) : undefined, dealer: d?.name ?? IN_HOUSE_DEALER }));
                    }}
                    style={{ ...fieldBox, width: "100%", boxSizing: "border-box", background: "var(--bg-primary)", borderColor: "var(--accent-glow)", cursor: "pointer", outline: "none" }}
                  >
                    <option value="">{IN_HOUSE_DEALER}</option>
                    {(dealers ?? []).map(d => <option key={d.id} value={String(d.id)}>{d.name}</option>)}
                  </select>
                ) : (
                  <div style={{ ...readSt, color: "var(--text-primary)", fontWeight: 600 }}>{dealerRecord?.name || job.dealer || IN_HOUSE_DEALER}</div>
                )}
                {!editing && dealerRecord && (dealerRecord.address || dealerRecord.contact) && (
                  <p style={{ fontSize: 11, color: "var(--text-muted)", marginTop: 2, fontFamily: "'Plus Jakarta Sans', sans-serif" }}>
                    {[dealerRecord.address, dealerRecord.contact].filter(Boolean).join(" · ")}
                  </p>
                )}
              </div>

              <div>
                <label style={lab}>Internal number</label>
                <div style={{ ...readSt, color: "var(--accent)", fontWeight: 700 }}>{job.id}</div>
              </div>
              {/* This showed a hard-coded dash — the dealer's own docket
                  number was stored and never displayed. */}
              {field("Dealer job number", "dealerJobNo")}

              {choice(
                "Agent",
                "technician",
                technicians.map(t => ({
                  value: t.name,
                  // Suspended staff stay pickable — they may still be holding
                  // the job — but the list says so rather than hiding it.
                  text: t.available ? t.name : `${t.name} (inactive)`,
                })),
              )}
              {choice("Priority", "priority", ["Low", "Normal", "High", "Urgent"].map(v => ({ value: v, text: v })))}

              <div>
                <label style={lab}>Accepted date</label>
                <div style={{ ...readSt, color: "var(--text-primary)" }}>{dayName}, {monthName} {d.getDate()}, {d.getFullYear()}</div>
              </div>
              {/* From the "Job created" status event, which records the
                  signed-in person who booked it in. */}
              <div>
                <label style={lab}>Accepted by</label>
                {timeline.acceptedBy
                  ? <div style={{ ...readSt, color: "var(--text-primary)" }}>{timeline.acceptedBy}</div>
                  : <div style={{ ...readSt, color: "var(--text-muted)", fontStyle: "italic" }}>{timeline.loading ? "…" : "—"}</div>}
              </div>

              {/* Read as a promise kept or broken, not as a raw date string. */}
              {editing ? field("Estimated completion", "estimatedCompletion", { type: "date" }) : (
                <div>
                  <label style={lab}>Estimated completion</label>
                  <div style={{ ...readSt, color: "var(--text-primary)" }}>{job.estimatedCompletion ? <DueDate job={job} /> : "—"}</div>
                </div>
              )}
              {field("Repair warranty", "jobWarranty")}
            </>)}

            <JobTimeline steps={timeline.steps} loading={timeline.loading} />

            {job.cancelReason && (
              <div style={{ padding: "11px 14px", borderRadius: 12, background: "rgba(248,113,113,0.06)", border: "1px solid rgba(248,113,113,0.25)" }}>
                <p style={{ fontSize: 10, fontWeight: 700, color: "#f87171", letterSpacing: "0.08em", textTransform: "uppercase", marginBottom: 6, fontFamily: "'Plus Jakarta Sans', sans-serif" }}>Cancellation reason</p>
                {editing ? (
                  <input
                    value={String(val("cancelReason") ?? "")}
                    onChange={e => set("cancelReason", e.target.value as RepairJob["cancelReason"])}
                    style={{ ...fieldBox, width: "100%", boxSizing: "border-box", background: "var(--bg-primary)", borderColor: "rgba(248,113,113,0.4)", outline: "none" }}
                  />
                ) : (
                  <p style={{ fontSize: 12.5, color: "var(--text-primary)", fontFamily: "'Plus Jakarta Sans', sans-serif", lineHeight: 1.45 }}>{job.cancelReason}</p>
                )}
              </div>
            )}

            {section(<User size={11} strokeWidth={2.4} />, "Owner data", "#60a5fa", <>
              {field("Name", "customerName")}
              {field("Contact no.", "phone", { kind: "phone" })}
              {field("Customer email", "customerEmail", { type: "email", grow: true })}
              <div>
                <label style={lab}>Messages</label>
                {editing ? (
                  <label style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 12.5, color: "var(--text-primary)", cursor: "pointer", fontFamily: "'Plus Jakarta Sans', sans-serif" }}>
                    <input type="checkbox" checked={val("sendSms") !== false} onChange={e => setDraft(d => ({ ...d, sendSms: e.target.checked }))} />
                    Send messages about this job
                  </label>
                ) : (
                  <p style={{ fontSize: 12.5, fontWeight: 600, color: job.sendSms === false ? "#dc2626" : "var(--text-primary)", fontFamily: "'Plus Jakarta Sans', sans-serif" }}>
                    {job.sendSms === false ? "Off: customer asked for none" : "On"}
                  </p>
                )}
              </div>
            </>)}

            {section(<Smartphone size={11} strokeWidth={2.4} />, "Device", "#4ade80", <>
              {editing ? (
                <div>
                  <label style={lab}>Brand</label>
                  <Combobox
                    value={String(val("brand") ?? "")}
                    options={brandOptions}
                    onChange={v => set("brand", v)}
                    placeholder="Type or select…"
                    inputStyle={{ ...fieldBox, width: "100%", boxSizing: "border-box", background: "var(--bg-primary)", borderColor: "var(--accent-glow)", outline: "none" }}
                  />
                </div>
              ) : field("Brand", "brand")}
              {editing ? (
                <div>
                  <label style={lab}>Model</label>
                  <input
                    list="job-edit-models"
                    value={String(val("model") ?? "")}
                    onChange={e => set("model", e.target.value)}
                    style={{ ...fieldBox, width: "100%", boxSizing: "border-box", background: "var(--bg-primary)", borderColor: "var(--accent-glow)", outline: "none", fontFamily: "'Plus Jakarta Sans', sans-serif" }}
                  />
                  <datalist id="job-edit-models">{modelOptions.map(m => <option key={m} value={m} />)}</datalist>
                </div>
              ) : field("Model", "model")}
              {field("IMEI no.", "imei", { mono: true, kind: "imei" })}
              {editing ? (
                <div>
                  <label style={lab}>Model number</label>
                  <input
                    list="job-edit-model-numbers"
                    value={String(val("modelNumber") ?? "")}
                    onChange={e => setModelNumber(e.target.value)}
                    placeholder="SM-A145F"
                    style={{ ...fieldBox, width: "100%", boxSizing: "border-box", background: "var(--bg-primary)", borderColor: "var(--accent-glow)", outline: "none", fontFamily: "monospace" }}
                  />
                  <datalist id="job-edit-model-numbers">{modelNumberOptions.map(m => <option key={m} value={m} />)}</datalist>
                  {modelLookup.get(normaliseModelNumber(String(val("modelNumber") ?? ""))) && (
                    <p style={{ fontSize: 10.5, color: "#4ade80", marginTop: 4, fontFamily: "'Plus Jakarta Sans', sans-serif" }}>
                      Recognised — brand and model filled in.
                    </p>
                  )}
                </div>
              ) : field("Model number", "modelNumber", { mono: true })}
              {field("Reported fault", "issue", { grow: true })}
              {/* The unlock code, as intake records it: a type, and the code
                  itself for the types that have one. Added here because a
                  customer often gives the code after the phone is already on
                  the shelf, and until now the only way in was a new job. */}
              {(() => {
                const type = val("passcodeType") ?? "None";
                const hasCode = type === "PIN" || type === "Pattern" || type === "Password";
                const code = String(val("devicePasscode") ?? "");
                return (
                  <>
                    <div>
                      <label style={lab}>Passcode type</label>
                      {editing ? (
                        <select
                          value={type}
                          onChange={e => {
                            const next = e.target.value as RepairJob["passcodeType"];
                            set("passcodeType", next);
                            if (!(next === "PIN" || next === "Pattern" || next === "Password")) set("devicePasscode", "");
                          }}
                          style={{ ...fieldBox, width: "100%", boxSizing: "border-box", background: "var(--bg-primary)", borderColor: "var(--accent-glow)", outline: "none", fontFamily: "'Plus Jakarta Sans', sans-serif" }}
                        >
                          {["None", "PIN", "Pattern", "Password", "Provided Separately"].map(t => <option key={t} value={t}>{t}</option>)}
                        </select>
                      ) : (
                        <div style={{ ...readSt, color: type === "None" ? "var(--text-muted)" : "var(--text-primary)" }}>{type}</div>
                      )}
                    </div>
                    <div>
                      <label style={lab}>Device passcode</label>
                      {editing ? (
                        <input
                          value={hasCode ? code : ""}
                          disabled={!hasCode}
                          onChange={e => set("devicePasscode", e.target.value)}
                          placeholder={hasCode ? (type === "Pattern" ? "e.g. 1-2-3-6-9" : type === "PIN" ? "e.g. 1234" : "Password") : "Pick a type first"}
                          style={{ ...fieldBox, width: "100%", boxSizing: "border-box", background: "var(--bg-primary)", borderColor: "var(--accent-glow)", outline: "none", fontFamily: "monospace", opacity: hasCode ? 1 : 0.5 }}
                        />
                      ) : (
                        <div style={{ ...readSt, fontFamily: "monospace", color: hasCode && code ? "var(--text-primary)" : "var(--text-muted)" }}>
                          {hasCode && code ? code : "—"}
                        </div>
                      )}
                    </div>
                  </>
                );
              })()}
            </>)}

            {section(<Wallet size={11} strokeWidth={2.4} />, "Charges", "#fbbf24", <>
              {/* Two figures, because they are two facts. estimatedCost is
                  what the customer will be charged — the quote until the job
                  is finished, the final price after — and originalEstimate
                  keeps the quote once the final is written over it. One box
                  labelled "Estimated cost" showed whichever the field held,
                  so on a finished job the estimate was gone and the final was
                  mislabelled as an estimate. */}
              <div>
                <label style={lab}>Estimated cost (Rs.)</label>
                {editing ? (
                  <input
                    type="number" min={0}
                    value={quoted}
                    onChange={e => {
                      const n = Number(e.target.value);
                      set("originalEstimate", n);
                      // Before completion the quote IS the charge: changing it
                      // changes what the bench will finish against.
                      if (!finished) set("estimatedCost", n);
                    }}
                    style={{ ...fieldBox, width: "100%", boxSizing: "border-box", background: "var(--bg-primary)", borderColor: "var(--accent-glow)", outline: "none", fontFamily: "'Plus Jakarta Sans', sans-serif" }}
                  />
                ) : (
                  <div style={readSt}>{rs(quoted)}</div>
                )}
              </div>
              <div>
                <label style={lab}>Final price (Rs.)</label>
                {editing && finished ? (
                  <input
                    type="number" min={0}
                    value={Number(val("estimatedCost") ?? 0)}
                    onChange={e => set("estimatedCost", Number(e.target.value))}
                    style={{ ...fieldBox, width: "100%", boxSizing: "border-box", background: "var(--bg-primary)", borderColor: "var(--accent-glow)", outline: "none", fontFamily: "'Plus Jakarta Sans', sans-serif" }}
                  />
                ) : (
                  <div style={{ ...readSt, color: finished ? "var(--text-primary)" : "var(--text-muted)" }} title={finished ? undefined : "Set by the technician when the job is finished"}>
                    {finished ? rs(Number(val("estimatedCost") ?? 0)) : "Set at completion"}
                  </div>
                )}
              </div>
              {field("Advance paid (Rs.)", "advancePaid", { type: "number" })}
              {/* The figure the fields above are actually about. It was in
                  neither mode — every cashier worked it out in their head. */}
              <div style={{ gridColumn: "1 / -1", display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10, padding: "9px 13px", borderRadius: 8, background: "var(--bg-secondary)", border: "1px solid var(--border)" }}>
                <span style={{ fontSize: 10.5, fontWeight: 700, letterSpacing: "0.07em", textTransform: "uppercase", color: "var(--text-muted)", fontFamily: "'Plus Jakarta Sans', sans-serif" }}>
                  {balance >= 0 ? (finished ? "Balance on the final price" : "Balance on the estimate") : "Advance over the price"}
                </span>
                <span style={{ fontSize: 14.5, fontWeight: 800, color: balance > 0 ? "#fbbf24" : balance < 0 ? "#60a5fa" : "var(--text-secondary)", fontFamily: "'Plus Jakarta Sans', sans-serif" }}>
                  {rs(Math.abs(balance))}
                </span>
              </div>

              {/* Sent to an outside agent: what that cost the shop, and who has
                  (or had) the device — so the price above can be read against
                  it without opening the agents screen. */}
              {agentTrips.length > 0 && (
                <div style={{ gridColumn: "1 / -1", borderRadius: 8, border: "1px solid rgba(167,139,250,0.35)", background: "rgba(167,139,250,0.06)", overflow: "hidden", fontFamily: "'Plus Jakarta Sans', sans-serif" }}>
                  <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10, padding: "9px 13px", borderBottom: "1px solid rgba(167,139,250,0.25)" }}>
                    <span style={{ fontSize: 10.5, fontWeight: 700, letterSpacing: "0.07em", textTransform: "uppercase", color: "#a78bfa" }}>
                      Agent cost
                    </span>
                    <span style={{ fontSize: 14.5, fontWeight: 800, color: "#a78bfa" }}>{rs(agentCostTotal)}</span>
                  </div>
                  {agentTrips.map(t => {
                    const cost = transferCost(t);
                    const settled = t.actualCost != null;
                    // The outcome in the shop's words, not the transfer's
                    // status: "Return" here means it could not be repaired.
                    const outcome = AGENT_OUTCOMES.find(o => o.id === transferOutcome(t));
                    return (
                      <div key={t.id} style={{ display: "flex", justifyContent: "space-between", gap: 12, padding: "9px 13px", borderBottom: "1px solid var(--border)" }}>
                        <div style={{ minWidth: 0 }}>
                          <div style={{ fontSize: 13, fontWeight: 700, color: "var(--text-primary)" }}>
                            {t.agentName ?? `Agent #${t.agentId}`}
                            <span
                              title={outcome ? outcome.blurb : "Still at the agent"}
                              style={{ marginLeft: 8, fontSize: 10.5, fontWeight: 700, padding: "1px 7px", borderRadius: 10, background: outcome ? outcome.bg : "rgba(245,158,11,0.15)", color: outcome ? outcome.color : "#d97706" }}
                            >
                              {outcome ? outcome.label : "With agent"}
                            </span>
                          </div>
                          <div style={{ fontSize: 11.5, color: "var(--text-muted)", marginTop: 2, lineHeight: 1.5 }}>
                            {[
                              t.agentContact,
                              `Sent ${new Date(t.sentAt).toLocaleDateString("en-LK", { day: "numeric", month: "short" })}${t.sentBy ? ` by ${t.sentBy}` : ""}`,
                              t.returnedAt
                                ? `Back ${new Date(t.returnedAt).toLocaleDateString("en-LK", { day: "numeric", month: "short" })}`
                                : t.expectedReturn ? `Expected ${new Date(`${t.expectedReturn}T00:00:00`).toLocaleDateString("en-LK", { day: "numeric", month: "short" })}` : null,
                            ].filter(Boolean).join(" · ")}
                          </div>
                          {t.reason && <div style={{ fontSize: 11.5, color: "var(--text-secondary)", marginTop: 1 }}>{t.reason}</div>}
                        </div>
                        <div style={{ textAlign: "right", flexShrink: 0 }}>
                          <div style={{ fontSize: 13, fontWeight: 700, color: "var(--text-primary)" }}>{cost > 0 ? rs(cost) : "—"}</div>
                          <div style={{ fontSize: 10.5, color: "var(--text-muted)" }}>
                            {settled
                              ? (t.agreedCost != null && t.agreedCost !== t.actualCost ? `charged · agreed ${rs(t.agreedCost)}` : "charged")
                              : t.agreedCost != null ? "agreed" : "not quoted"}
                          </div>
                        </div>
                      </div>
                    );
                  })}
                  {/* What is left for the shop once the agent is paid. */}
                  <div style={{ display: "flex", justifyContent: "space-between", gap: 10, padding: "9px 13px" }}>
                    <span style={{ fontSize: 10.5, fontWeight: 700, letterSpacing: "0.07em", textTransform: "uppercase", color: "var(--text-muted)" }}>
                      {finished ? "Final price less agent cost" : "Estimate less agent cost"}
                    </span>
                    <span style={{ fontSize: 13.5, fontWeight: 800, color: agentMargin < 0 ? "#ef4444" : "#16a34a" }}>
                      {agentMargin < 0 ? `− ${rs(-agentMargin)}` : rs(agentMargin)}
                    </span>
                  </div>
                </div>
              )}
            </>)}

            {/* Written by the bench, so shown when there is something to show
                — an empty pair of boxes on every job would say nothing. */}
            {(editing || job.techRemarks || job.futureFaults) && section(<ClipboardList size={11} strokeWidth={2.4} />, "Technician notes", "#94a3b8", <>
              {field("Technician remarks", "techRemarks", { grow: true })}
              {field("Future faults noted", "futureFaults", { grow: true })}
            </>)}

            {section(<Package size={11} strokeWidth={2.4} />, "Submission details", "#38bdf8", <>
              {tickGrid(["Equipment", "Antenna", "Back cover", "Other issue", "Battery", "Charger", "SIM card"], i => items.includes(i), toggleItem, 4)}
              <div style={{ gridColumn: "1 / -1", display: "flex", alignItems: "center", gap: 10, paddingTop: 11, borderTop: "1px solid var(--border)" }}>
                <span style={{ fontSize: 10, fontWeight: 700, color: "var(--text-muted)", textTransform: "uppercase" as const, letterSpacing: "0.07em", fontFamily: "'Plus Jakarta Sans', sans-serif" }}>Warranty</span>
                {(["Yes", "No"] as const).map(opt => (
                  <label key={opt} style={{ display: "flex", alignItems: "center", gap: 5, fontSize: 12, color: "var(--text-secondary)", cursor: "default", fontFamily: "'Plus Jakarta Sans', sans-serif" }}>
                    <input type="radio" disabled readOnly checked={opt === "No"} style={{ accentColor: "var(--accent)" }} />{opt}
                  </label>
                ))}
              </div>
            </>)}

            {section(<AlertCircle size={11} strokeWidth={2.4} />, "Fault type", "#f87171", (
              tickGrid(faultRows.flat(), hasFault, toggleFault, 4)
            ))}
          </div>
        </div>
      </div>
    </div>,
    document.body
  );
}

// ─── Advance Refund ───────────────────────────────────────────────────────────

/**
 * Giving an intake advance back.
 *
 * The case this exists for: Rs. 5,000 taken at the counter against a Rs. 10,000
 * estimate, the phone turns out to be unrepairable, and both the handset and
 * the money go back.
 *
 * The advance itself is never edited down. Rs. 5,000 was received — that stays
 * true after Rs. 5,000 is handed back, and the customer is holding a receipt
 * that says so. What appears here instead is the second half of the story: the
 * refund, its reason, its date and its CR- reference, sitting beside the
 * original amount so the pair reads as the transaction trail it is.
 *
 * Writing it is one database call (see refund_repair_advance) because it is
 * three linked facts — the money out, the flag on the job, and the reversal of
 * any credit charge the job raised. Done from here one at a time, a failure
 * halfway leaves the shop having paid out money it has no record of.
 */
function AdvanceRefundPanel({ job, mayRefund }: { job: RepairJob; mayRefund: boolean }) {
  const { returns, reload } = useJobCashReturns(job.id);
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [amount, setAmount] = useState("");
  const [reason, setReason] = useState("");
  const [method, setMethod] = useState("Cash");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const refund = returns.find(r => r.kind === "Advance Refund") ?? null;
  const amt = parseFloat(amount) || 0;
  // What the database will actually allow back: only the part of the advance
  // that is not covering a charge. On a normal repair that is nothing — the
  // advance comes off the bill instead.
  const refundable = Math.max(0, job.advancePaid - job.estimatedCost);
  const canSave = amt > 0 && amt <= refundable && reason.trim() !== "" && !busy;

  // Nothing was taken, so there is nothing to give back and no panel to show.
  if (job.advancePaid <= 0 && !refund) return null;

  const save = async () => {
    setBusy(true); setError(null);
    try {
      const cr = await refundRepairAdvance(job.id, amt, reason.trim(), method);
      toast.success(`Rs. ${amt.toLocaleString()} refunded · ${cr.ref}`);
      setOpen(false);
      await reload();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const boxSt: React.CSSProperties = {
    padding: "7px 10px", borderRadius: 7, border: "1px solid var(--border)",
    background: "var(--bg-card)", color: "var(--text-primary)", fontSize: 12,
    fontFamily: "'Plus Jakarta Sans', sans-serif", width: "100%", boxSizing: "border-box", outline: "none",
  };

  if (refund) {
    return (
      <div style={{
        display: "flex", alignItems: "flex-start", gap: 9, padding: "9px 20px",
        borderBottom: "1px solid var(--border)",
        background: "rgba(96,165,250,0.08)",
      }}>
        <RotateCcw size={12} style={{ color: "var(--accent)", flexShrink: 0, marginTop: 2 }} />
        <div style={{ fontSize: 11.5, color: "var(--text-secondary)", fontFamily: "'Plus Jakarta Sans', sans-serif", lineHeight: 1.6 }}>
          <strong style={{ color: "var(--accent)" }}>Advance refunded.</strong>{" "}
          Rs. {refund.amount.toLocaleString()} returned on{" "}
          {new Date(refund.returnedOn).toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric" })}
          {refund.method ? ` by ${refund.method}` : ""} · <strong>{refund.ref}</strong>
          <br />
          <span style={{ color: "var(--text-muted)" }}>Reason: {refund.reason}</span>
          {/* Both halves, deliberately. The advance is not edited down, so the
              trail reads: this much came in, this much went back. */}
          <br />
          <span style={{ color: "var(--text-muted)" }}>
            Rs. {job.advancePaid.toLocaleString()} was received at intake and Rs. {refund.amount.toLocaleString()} returned.
          </span>
        </div>
      </div>
    );
  }

  // Only a job that is not being charged for owes its advance back. Elsewhere
  // the advance settles the bill, and the database refuses the refund anyway.
  if (!mayRefund || refundable <= 0) return null;

  return (
    <div style={{ padding: "9px 20px", borderBottom: "1px solid var(--border)", background: "var(--bg-secondary)" }}>
      {!open ? (
        <div style={{ display: "flex", alignItems: "center", gap: 9, flexWrap: "wrap" }}>
          <RotateCcw size={11} style={{ color: "var(--text-muted)", flexShrink: 0 }} />
          <p style={{ fontSize: 11.5, color: "var(--text-muted)", fontFamily: "'Plus Jakarta Sans', sans-serif" }}>
            Rs. {job.advancePaid.toLocaleString()} was taken in advance on this job.
          </p>
          <button
            onClick={() => { setAmount(String(refundable)); setOpen(true); }}
            style={{
              marginLeft: "auto", display: "flex", alignItems: "center", gap: 5,
              padding: "5px 11px", borderRadius: 7, fontSize: 11.5, fontWeight: 600,
              border: "1px solid var(--accent)", background: "transparent",
              color: "var(--accent)", cursor: "pointer", fontFamily: "'Plus Jakarta Sans', sans-serif",
            }}
          >
            <RotateCcw size={11} /> Refund advance
          </button>
        </div>
      ) : (
        <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
          <div style={{ display: "grid", gridTemplateColumns: "140px 160px 1fr", gap: 8 }}>
            <div>
              <label style={labelSt}>Amount (Rs.)</label>
              <input type="number" min={1} max={refundable} step="0.01" autoFocus
                value={amount} onChange={e => setAmount(e.target.value)} style={boxSt} />
            </div>
            <div>
              <label style={labelSt}>Paid back by</label>
              <select value={method} onChange={e => setMethod(e.target.value)} style={{ ...boxSt, cursor: "pointer" }}>
                {["Cash", "Bank Transfer", "Cheque", "Card reversal"].map(m => <option key={m} value={m}>{m}</option>)}
              </select>
            </div>
            <div>
              <label style={labelSt}>Reason</label>
              <input value={reason} onChange={e => setReason(e.target.value)}
                placeholder="e.g. Device unrepairable, returned to customer" style={boxSt} />
            </div>
          </div>

          {amt > refundable && (
            <p style={{ fontSize: 11, color: "#f87171", fontFamily: "'Plus Jakarta Sans', sans-serif" }}>
              Only Rs. {refundable.toLocaleString()} is refundable — the rest of the advance covers the Rs. {job.estimatedCost.toLocaleString()} charged.
            </p>
          )}
          {error && (
            <p style={{ fontSize: 11.5, color: "#f87171", fontFamily: "'Plus Jakarta Sans', sans-serif", lineHeight: 1.5 }}>{error}</p>
          )}

          <div style={{ display: "flex", gap: 7, justifyContent: "flex-end" }}>
            <button onClick={() => { setOpen(false); setError(null); }}
              style={{ padding: "6px 13px", borderRadius: 7, fontSize: 11.5, fontWeight: 600, border: "1px solid var(--border)", background: "transparent", color: "var(--text-secondary)", cursor: "pointer", fontFamily: "'Plus Jakarta Sans', sans-serif" }}>
              Cancel
            </button>
            <button onClick={save} disabled={!canSave}
              style={{ padding: "6px 13px", borderRadius: 7, fontSize: 11.5, fontWeight: 700, border: "1px solid var(--accent)", background: "var(--accent)", color: "var(--accent-fg)", cursor: canSave ? "pointer" : "not-allowed", opacity: canSave ? 1 : 0.45, fontFamily: "'Plus Jakarta Sans', sans-serif" }}>
              {busy ? "Recording…" : "Record refund"}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

// ─── Issue Job Modal ──────────────────────────────────────────────────────────

export function IssueJobModal({ job, onClose, onIssued }: {
  job: RepairJob;
  onClose: () => void;
  onIssued: (data: Omit<IssueInvoiceData, "job" | "invoiceNo" | "createdAt">) => Promise<void>;
}) {
  const [name,          setName]          = useState(job.customerName);
  const [phone,         setPhone]         = useState(job.phone);
  const [nic,           setNic]           = useState("");
  const [email,         setEmail]         = useState("");
  const [imei,          setImei]          = useState(job.imei || "");
  const [discount,      setDiscount]      = useState("0");
  const [payingNow,     setPayingNow]     = useState("");
  /**
   * Whose account the unpaid balance goes on.
   *
   * This replaced a free-text "approving admin name". That field asked the
   * cashier to type a name nobody checked, and then recorded the wrong thing:
   * who said yes, rather than who owes the money. The account is the fact the
   * shop needs — it is what the balance lands on, what the statement is run
   * from, and what somebody chases in a month.
   */
  const [creditAccount, setCreditAccount] = useState<CreditAccount | null>(null);
  /**
   * The warranty line, in two halves.
   *
   * The period comes from the warranty the technician issued at completion
   * when there is one, so the counter is confirming rather than retyping.
   * The outcome is not asked at all: the job knows whether it was a normal
   * repair, a return, a cash return or free of charge, and the invoice used
   * to say "[NORMAL]" on every one of them because that was the first option
   * in a list.
   */
  const { getWarrantyForJob } = useWarranty();
  const issued = getWarrantyForJob(job.id);
  const [period, setPeriod] = useState<WarrantyPeriod>(
    issued ? periodFromDays(issued.durationDays) : periodOf(job.jobWarranty),
  );
  const warranty = warrantyLine(period, job.completionType);
  const [submitting,    setSubmitting]    = useState(false);

  const discountAmt      = parseFloat(discount) || 0;
  const lineTotal        = Math.max(0, job.estimatedCost - discountAmt);
  const netDue           = Math.max(0, lineTotal - job.advancePaid);
  const payingNowDisplay = payingNow === "" ? netDue.toString() : payingNow;
  const effectivePaying  = parseFloat(payingNowDisplay) || 0;
  const effectiveDue     = Math.max(0, netDue - effectivePaying);
  const effectiveCredit  = effectiveDue > 0;
  const canIssue         = !!name && !!phone && (!effectiveCredit || !!creditAccount);

  const fields = [
    { label: "Full Name",  value: name,  set: setName,  placeholder: "Customer name" },
    { label: "Phone",      value: phone, set: setPhone, placeholder: "07X XXX XXXX" },
    { label: "NIC",        value: nic,   set: setNic,   placeholder: "XXXXXXXXX V" },
    { label: "Email",      value: email, set: setEmail, placeholder: "Optional" },
    { label: "IMEI No.",   value: imei,  set: setImei,  placeholder: "15-digit IMEI" },
  ];

  const handleIssue = async () => {
    if (submitting) return;
    setSubmitting(true);
    await onIssued({
      name, phone, nic, email, imei,
      discount: discountAmt,
      paidAmount: job.advancePaid + effectivePaying,
      dueAmount: effectiveDue,
      isCredit: effectiveCredit,
      // The invoice line that used to name the approving admin now names the
      // account carrying the balance, which is what a customer holding the
      // paper actually needs to see.
      adminApprover: effectiveCredit ? (creditAccount?.name ?? "") : "",
      creditAccount: effectiveCredit ? creditAccount : null,
      warranty,
    });
    // On success the parent closes this modal (setIssueJobTarget(null)), so
    // there's nothing left to reset here — only an unexpected throw would
    // leave it mounted, and even then the cashier can just try again.
  };

  return createPortal(
    <div style={{ position: "fixed", inset: 0, zIndex: 1001, background: "rgba(0,0,0,0.65)", backdropFilter: "blur(4px)", display: "flex", alignItems: "center", justifyContent: "center" }}
      onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div style={{ background: "var(--bg-card)", border: "1px solid var(--border)", borderRadius: 14, width: "min(720px, calc(100vw - 24px))", maxHeight: "92vh", boxShadow: "0 24px 64px rgba(0,0,0,0.5)", display: "flex", flexDirection: "column", overflow: "hidden" }}>

        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", padding: "14px 18px", borderBottom: "1px solid var(--border)", background: "var(--bg-secondary)", flexShrink: 0 }}>
          <div>
            <p style={{ fontSize: 14, fontWeight: 700, color: "var(--text-primary)", fontFamily: "'Plus Jakarta Sans', sans-serif" }}>Issue This Job</p>
            <p style={{ fontSize: 11, color: "var(--text-muted)", marginTop: 1, fontFamily: "'Plus Jakarta Sans', sans-serif" }}>{job.id} · {job.brand} {job.model} · {job.issue}</p>
          </div>
          <button onClick={onClose} style={{ width: 28, height: 28, borderRadius: 7, border: "1px solid var(--border)", background: "transparent", color: "var(--text-muted)", cursor: "pointer", display: "flex", alignItems: "center", justifyContent: "center" }}>
            <X size={14} />
          </button>
        </div>

        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", overflowY: "auto", flex: 1 }}>
          <div style={{ padding: "16px 18px", borderRight: "1px solid var(--border)", display: "flex", flexDirection: "column", gap: 11 }}>
            <p style={{ fontSize: 11, fontWeight: 700, color: "var(--text-muted)", letterSpacing: "0.08em", textTransform: "uppercase", fontFamily: "'Plus Jakarta Sans', sans-serif" }}>Customer Information</p>
            {fields.map(f => (
              <div key={f.label}>
                <label style={labelSt}>{f.label}</label>
                <input value={f.value} onChange={(e) => f.set(e.target.value)} placeholder={f.placeholder} style={inputSt} />
              </div>
            ))}
          </div>

          <div style={{ padding: "16px 18px", display: "flex", flexDirection: "column", gap: 11 }}>
            <p style={{ fontSize: 11, fontWeight: 700, color: "var(--text-muted)", letterSpacing: "0.08em", textTransform: "uppercase", fontFamily: "'Plus Jakarta Sans', sans-serif" }}>Bill Summary</p>

            <div style={{ background: "var(--bg-primary)", border: "1px solid var(--border)", borderRadius: 9, padding: "10px 12px", display: "flex", flexDirection: "column", gap: 5 }}>
              {[{ k: "Device", v: `${job.brand} ${job.model}` }, { k: "Issue", v: job.issue }, { k: "Technician", v: job.technician }, { k: "Priority", v: job.priority }].map(r => (
                <div key={r.k} style={{ display: "flex", justifyContent: "space-between", fontSize: 11.5 }}>
                  <span style={{ color: "var(--text-muted)" }}>{r.k}</span>
                  <span style={{ fontWeight: 600, color: "var(--text-primary)" }}>{r.v}</span>
                </div>
              ))}
            </div>

            <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
              {[{ k: "Estimated Cost", v: `Rs. ${job.estimatedCost.toLocaleString()}` }, { k: "Advance Paid", v: `Rs. ${job.advancePaid.toLocaleString()}` }].map(r => (
                <div key={r.k} style={{ display: "flex", justifyContent: "space-between", fontSize: 12 }}>
                  <span style={{ color: "var(--text-muted)" }}>{r.k}</span>
                  <span style={{ color: "var(--text-primary)" }}>{r.v}</span>
                </div>
              ))}

              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", fontSize: 12 }}>
                <span style={{ color: "var(--text-muted)" }}>Discount</span>
                <input type="number" min={0} value={discount} onChange={(e) => setDiscount(e.target.value)}
                  style={{ width: 90, padding: "4px 8px", borderRadius: 6, border: "1px solid var(--border)", background: "var(--bg-primary)", color: "var(--text-primary)", fontSize: 12, outline: "none", textAlign: "right" }} />
              </div>

              <div style={{ borderTop: "1px solid var(--border)", marginTop: 2, paddingTop: 7, display: "flex", justifyContent: "space-between", fontSize: 13, fontWeight: 700 }}>
                <span style={{ color: "var(--text-primary)" }}>Line Total</span>
                <span style={{ color: "var(--accent)" }}>Rs. {lineTotal.toLocaleString()}</span>
              </div>

              <div style={{ display: "flex", justifyContent: "space-between", fontSize: 11.5 }}>
                <span style={{ color: "var(--text-muted)" }}>Balance After Advance</span>
                <span style={{ color: "var(--text-secondary)" }}>Rs. {netDue.toLocaleString()}</span>
              </div>

              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", fontSize: 12 }}>
                <span style={{ color: "var(--text-muted)" }}>Paid Amount</span>
                <input type="number" min={0} max={netDue} value={payingNowDisplay} onChange={(e) => setPayingNow(e.target.value)}
                  style={{ width: 110, padding: "4px 8px", borderRadius: 6, border: `1px solid ${effectiveCredit ? "rgba(251,191,36,0.5)" : "var(--border)"}`, background: "var(--bg-primary)", color: "var(--text-primary)", fontSize: 12, outline: "none", textAlign: "right" }} />
              </div>

              {effectiveCredit ? (
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", padding: "7px 10px", borderRadius: 8, background: "rgba(251,191,36,0.08)", border: "1px solid rgba(251,191,36,0.3)", marginTop: 2 }}>
                  <div style={{ display: "flex", alignItems: "center", gap: 5 }}>
                    <CreditCard size={12} color="#fbbf24" strokeWidth={2.2} />
                    <span style={{ fontSize: 11.5, fontWeight: 700, color: "#fbbf24" }}>CREDIT PAYMENT</span>
                  </div>
                  <span style={{ fontSize: 12, fontWeight: 700, color: "#fbbf24" }}>Rs. {effectiveDue.toLocaleString()} due</span>
                </div>
              ) : (
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", padding: "7px 10px", borderRadius: 8, background: "rgba(74,222,128,0.07)", border: "1px solid rgba(74,222,128,0.25)", marginTop: 2 }}>
                  <div style={{ display: "flex", alignItems: "center", gap: 5 }}>
                    <CheckCircle size={12} color="#4ade80" strokeWidth={2.2} />
                    <span style={{ fontSize: 11.5, fontWeight: 700, color: "#4ade80" }}>FULLY SETTLED</span>
                  </div>
                </div>
              )}
            </div>

            {/* Who owes the Rs. 5,000, not who approved it. The same picker the
                sales screens use, so the account list, the headroom warning and
                the "open a new account" path are identical wherever a balance
                is put on credit. */}
            {effectiveCredit && (
              <CreditCustomerPicker
                selected={creditAccount}
                onSelect={setCreditAccount}
                pendingAmount={effectiveDue}
              />
            )}

            <div>
              <label style={labelSt}>Warranty</label>
              <select value={period} onChange={(e) => setPeriod(e.target.value as WarrantyPeriod)} style={{ ...inputSt, cursor: "pointer" }}>
                {WARRANTY_PERIODS.map(w => (
                  <option key={w} value={w}>{w}</option>
                ))}
              </select>
              {/* What will print, with the outcome the job already carries.
                  Said here so a Return going out as [RETURN] is seen before
                  it is on paper, not discovered on the customer's copy. */}
              <p style={{ fontSize: 10.5, color: "var(--text-muted)", marginTop: 5, fontFamily: "'Plus Jakarta Sans', sans-serif" }}>
                Prints as <strong style={{ color: "var(--text-secondary)" }}>{warranty}</strong>
                {issued ? " · from the technician's warranty" : ""}
                {job.completionType && job.completionType !== "Normal" ? ` · ${outcomeTag(job.completionType)} because the job ended as ${job.completionType}` : ""}
              </p>
            </div>
          </div>
        </div>

        <div style={{ display: "flex", justifyContent: "flex-end", gap: 8, padding: "12px 18px", borderTop: "1px solid var(--border)", background: "var(--bg-secondary)", flexShrink: 0 }}>
          <button onClick={onClose} style={{ padding: "8px 18px", borderRadius: 8, fontSize: 12, fontWeight: 600, border: "1px solid var(--border)", background: "transparent", color: "var(--text-secondary)", cursor: "pointer", fontFamily: "'Plus Jakarta Sans', sans-serif" }}>Cancel</button>
          <button onClick={handleIssue} disabled={!canIssue || submitting}
            style={{ display: "flex", alignItems: "center", gap: 6, padding: "8px 18px", borderRadius: 8, fontSize: 12, fontWeight: 600, border: `1px solid ${effectiveCredit ? "#fbbf24" : "#60a5fa"}`, background: effectiveCredit ? "#fbbf24" : "#60a5fa", color: effectiveCredit ? "#000" : "#fff", cursor: canIssue && !submitting ? "pointer" : "not-allowed", opacity: canIssue && !submitting ? 1 : 0.45, fontFamily: "'Plus Jakarta Sans', sans-serif" }}>
            {effectiveCredit ? <ShieldCheck size={12} strokeWidth={2.2} /> : <Send size={12} strokeWidth={2.2} />}
            {submitting ? "Generating invoice…" : effectiveCredit ? "Approve & Issue" : "Issue Job"}
          </button>
        </div>
      </div>
    </div>,
    document.body
  );
}

// ─── Repair Invoice Preview ───────────────────────────────────────────────────

export function RepairInvoicePreview({ data, onClose }: { data: IssueInvoiceData; onClose: () => void }) {
  const invoiceRef = useRef<HTMLDivElement>(null);

  const pageCss = "@page { size: A4 portrait; margin: 15mm; }";
  usePersistInvoiceDocument(data.invoiceNo, invoiceRef, pageCss);

  const handlePrint = () => {
    if (!invoiceRef.current) return;
    const printDiv = document.createElement("div");
    printDiv.id = "__rp__";
    printDiv.innerHTML = invoiceRef.current.outerHTML;
    document.body.appendChild(printDiv);
    const styleEl = document.createElement("style");
    styleEl.id = "__rp_style__";
    styleEl.textContent = `
      @page { size: A4 portrait; margin: 15mm; }
      #__rp__ { display: none; }
      @media print {
        body { visibility: hidden; }
        #__rp__ { display: block !important; visibility: visible; position: fixed; top: 0; left: 0; width: 100%; }
        #__rp__ * { visibility: visible; }
      }
    `;
    document.head.appendChild(styleEl);
    window.print();
    setTimeout(() => {
      document.getElementById("__rp__")?.remove();
      document.getElementById("__rp_style__")?.remove();
    }, 500);
  };

  return createPortal(
    <div style={{ position: "fixed", inset: 0, zIndex: 1002, background: "rgba(0,0,0,0.7)", backdropFilter: "blur(4px)", display: "flex", alignItems: "center", justifyContent: "center" }}
      onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div style={{ background: "var(--bg-card)", border: "1px solid var(--border)", borderRadius: 14, width: "min(900px, calc(100vw - 24px))", maxHeight: "90vh", display: "flex", flexDirection: "column", overflow: "hidden", boxShadow: "0 24px 64px rgba(0,0,0,0.5)" }}>

        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", padding: "12px 18px", borderBottom: "1px solid var(--border)", background: "var(--bg-secondary)", flexShrink: 0 }}>
          <p style={{ fontSize: 13, fontWeight: 700, color: "var(--text-primary)", fontFamily: "'Plus Jakarta Sans', sans-serif" }}>
            Invoice Preview — {data.invoiceNo}
          </p>
          <div style={{ display: "flex", gap: 8 }}>
            <button onClick={handlePrint} style={{ display: "flex", alignItems: "center", gap: 5, padding: "6px 14px", borderRadius: 7, fontSize: 11, fontWeight: 600, border: "1px solid var(--accent)", background: "var(--accent)", color: "var(--accent-fg)", cursor: "pointer", fontFamily: "'Plus Jakarta Sans', sans-serif" }}>
              <Printer size={12} /> Print
            </button>
            <button onClick={onClose} style={{ width: 28, height: 28, borderRadius: 7, border: "1px solid var(--border)", background: "transparent", color: "var(--text-muted)", cursor: "pointer", display: "flex", alignItems: "center", justifyContent: "center" }}>
              <X size={14} />
            </button>
          </div>
        </div>

        <div style={{ overflowX: "auto", overflowY: "auto", padding: 20 }}>
          <JobIssuePrintable ref={invoiceRef} data={data} />
        </div>
      </div>
    </div>,
    document.body
  );
}

// ─── Finish Job Modal ─────────────────────────────────────────────────────────

function FinishJobModal({ job, onClose, onFinish }: {
  job: RepairJob;
  onClose: () => void;
  onFinish: (data: FinishJobData) => void;
}) {
  const [actionTaken,    setActionTaken]    = useState("");
  const [checkedByInput, setCheckedByInput] = useState("");
  const [checkedByList,  setCheckedByList]  = useState<string[]>([]);
  const [jobStatus,      setJobStatus]      = useState<JobStatus | "">("");
  const [advance,        setAdvance]        = useState(job.advancePaid.toString());
  const [totalPrice,     setTotalPrice]     = useState(job.estimatedCost.toString());
  const [partsCost,      setPartsCost]      = useState("0");
  const [warranty,       setWarranty]       = useState("");

  const addCheckedBy = () => {
    const name = checkedByInput.trim().toUpperCase();
    if (name && !checkedByList.includes(name)) { setCheckedByList(prev => [...prev, name]); setCheckedByInput(""); }
  };

  return createPortal(
    <div style={{ position: "fixed", inset: 0, zIndex: 1001, background: "rgba(0,0,0,0.65)", backdropFilter: "blur(4px)", display: "flex", alignItems: "center", justifyContent: "center" }}
      onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div style={{ background: "var(--bg-card)", border: "1px solid var(--border)", borderRadius: 14, width: "min(520px, calc(100vw - 24px))", boxShadow: "0 24px 64px rgba(0,0,0,0.5)", display: "flex", flexDirection: "column", overflow: "hidden" }}>

        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", padding: "14px 18px", borderBottom: "1px solid var(--border)", background: "var(--bg-secondary)" }}>
          <div>
            <p style={{ fontSize: 14, fontWeight: 700, color: "var(--text-primary)", fontFamily: "'Plus Jakarta Sans', sans-serif" }}>Finish Job</p>
            <p style={{ fontSize: 11, color: "var(--text-muted)", marginTop: 1, fontFamily: "'Plus Jakarta Sans', sans-serif" }}>{job.id} · {job.brand} {job.model} · {job.customerName}</p>
          </div>
          <button onClick={onClose} style={{ width: 28, height: 28, borderRadius: 7, border: "1px solid var(--border)", background: "transparent", color: "var(--text-muted)", cursor: "pointer", display: "flex", alignItems: "center", justifyContent: "center" }}>
            <X size={14} />
          </button>
        </div>

        <div style={{ padding: "16px 18px", display: "flex", flexDirection: "column", gap: 14 }}>
          <div style={{ display: "flex", gap: 14 }}>
            <div style={{ flex: 1 }}>
              <label style={labelSt}>Action taken</label>
              <textarea value={actionTaken} onChange={(e) => setActionTaken(e.target.value)} placeholder="Describe the action taken..." rows={5}
                style={{ width: "100%", padding: "8px 10px", borderRadius: 8, border: "1px solid var(--border)", background: "var(--bg-primary)", color: "var(--text-primary)", fontSize: 12, resize: "none", fontFamily: "'Plus Jakarta Sans', sans-serif", outline: "none", boxSizing: "border-box" }} />
            </div>
            <div style={{ flex: 1 }}>
              <label style={labelSt}>Checked by</label>
              <div style={{ display: "flex", gap: 6, marginBottom: 6 }}>
                <input value={checkedByInput} onChange={(e) => setCheckedByInput(e.target.value)}
                  onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); addCheckedBy(); } }}
                  placeholder="Name"
                  style={{ flex: 1, padding: "7px 10px", borderRadius: 7, border: "1px solid var(--border)", background: "var(--bg-primary)", color: "var(--text-primary)", fontSize: 12, outline: "none", fontFamily: "'Plus Jakarta Sans', sans-serif" }} />
                <button onClick={addCheckedBy} style={{ padding: "7px 12px", borderRadius: 7, fontSize: 11, fontWeight: 700, border: "1px solid var(--accent)", background: "var(--accent)", color: "var(--accent-fg)", cursor: "pointer" }}>add</button>
              </div>
              <div style={{ border: "1px solid var(--border)", borderRadius: 8, minHeight: 80, padding: "6px 10px", background: "var(--bg-primary)" }}>
                {checkedByList.length === 0
                  ? <p style={{ fontSize: 11, color: "var(--text-muted)", fontStyle: "italic", paddingTop: 2 }}>No names added</p>
                  : checkedByList.map((n, i) => <p key={i} style={{ fontSize: 12, fontWeight: 600, color: "var(--text-primary)", padding: "2px 0" }}>{n}</p>)
                }
              </div>
            </div>
          </div>

          <div>
            <label style={labelSt}>Job status</label>
            <select value={jobStatus} onChange={(e) => setJobStatus(e.target.value as JobStatus)}
              style={{ ...inputSt, cursor: "pointer", color: jobStatus ? "var(--text-primary)" : "var(--text-muted)" }}>
              <option value="">-- Select --</option>
              {(["Pending", "Completed", "Cancelled"] as JobStatus[]).map(s => (
                <option key={s} value={s}>{s}</option>
              ))}
            </select>
          </div>

          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: 10 }}>
            <div><label style={labelSt}>Advance</label><input type="number" min={0} value={advance} onChange={(e) => setAdvance(e.target.value)} style={inputSt} /></div>
            <div><label style={labelSt}>Total price</label><input type="number" min={0} value={totalPrice} onChange={(e) => setTotalPrice(e.target.value)} style={inputSt} /></div>
            <div><label style={labelSt}>Parts cost</label><input type="number" min={0} value={partsCost} onChange={(e) => setPartsCost(e.target.value)} style={inputSt} /></div>
          </div>

          <div>
            <label style={labelSt}>Warranty (Optional)</label>
            <select value={warranty} onChange={(e) => setWarranty(e.target.value)} style={{ ...inputSt, cursor: "pointer", color: warranty ? "var(--text-primary)" : "var(--text-muted)" }}>
              <option value="">-- SELECT --</option>
              {["1 Month", "3 Months", "6 Months", "1 Year", "2 Years"].map(w => <option key={w} value={w}>{w}</option>)}
            </select>
          </div>
        </div>

        <div style={{ display: "flex", justifyContent: "flex-end", gap: 8, padding: "12px 18px", borderTop: "1px solid var(--border)", background: "var(--bg-secondary)" }}>
          <button onClick={onClose} style={{ padding: "8px 18px", borderRadius: 8, fontSize: 12, fontWeight: 600, border: "1px solid var(--border)", background: "transparent", color: "var(--text-secondary)", cursor: "pointer" }}>Cancel</button>
          <button onClick={() => onFinish({ actionTaken, checkedBy: checkedByList, jobStatus: jobStatus as JobStatus, advance: parseFloat(advance) || 0, totalPrice: parseFloat(totalPrice) || 0, partsCost: parseFloat(partsCost) || 0, warranty })}
            disabled={!jobStatus}
            style={{ padding: "8px 18px", borderRadius: 8, fontSize: 12, fontWeight: 600, border: "1px solid var(--accent)", background: "var(--accent)", color: "var(--accent-fg)", cursor: jobStatus ? "pointer" : "not-allowed", opacity: jobStatus ? 1 : 0.5 }}>
            Finish job
          </button>
        </div>
      </div>
    </div>,
    document.body
  );
}

// ─── Jobs Table ───────────────────────────────────────────────────────────────

interface JobsTableProps {
  view?: RepairView;
  title: string;
  /**
   * Land on one job rather than the whole list.
   *
   * Both are seeded once, at mount, from whoever navigated here — the scan
   * panel knows which job it just found, and sending somebody to a tab of
   * ninety rows to find it again is not a shortcut. Re-navigating remounts
   * this table (see the key in the cashier shell), so a second scan seeds a
   * second job rather than being ignored as "already mounted".
   */
  initialSearch?: string;
  openJobId?: string;
  /** Shown in the header card next to the search bar — same icon/description
   *  RepairManagement's own section card would otherwise render alone above
   *  this table, wasting a row. */
  icon?: React.ComponentType<{ size?: number; strokeWidth?: number }>;
  description?: string;
}

export default function JobsTable({ view = "All", title, icon: Icon, description, initialSearch, openJobId }: JobsTableProps) {
  const { addEntry } = useCashRegister();
  const { jobs: storedJobs, updateJob, dealers } = useRepair();
  const { sales } = useSales();
  // A job billed on credit is paid off when its account is settled, and the
  // invoice knows that even though the job's own figures don't.
  const allJobs = useMemo(() => {
    const settled = creditSettlements(storedJobs, sales);
    return settled.size === 0 ? storedJobs : storedJobs.map(j => (settled.has(j.id) ? { ...j, settledOnCredit: settled.get(j.id) } : j));
  }, [storedJobs, sales]);
  const toast = useToast();

  /** Manual pickup reminder — same SMS event the daily cron job sends
   *  automatically for anything waiting 7+ days, just triggered by a click
   *  instead of a schedule. Fire-and-forget like every other customer SMS
   *  here (see notifyJobEvent) — the toast is optimistic, not a delivery
   *  receipt; a real failure still lands in the console and sms_messages. */
  const sendReminder = (job: RepairJob) => {
    notifyJobEvent("reminder", job);
    toast.dialog("success", "Reminder sent", `A pickup reminder was sent to ${job.customerName || "the customer"}.`);
  };
  // What this cashier is allowed to do at the counter — an Admin is never
  // limited by it. Permissive while it loads, so a slow network cannot stop
  // someone taking a payment.
  const { can, isAdminCashier } = useMyPermissions();
  // Issuing a job draws a real invoice number and prints an invoice, so it is a
  // sale — it just never used to be written down as one.
  // Cancelling a finished job is an override worth attributing to a person, so
  // this stops being the literal string "Cashier".
  const { profile } = useAuth();
  const issueJob = useIssueJob();
  const isMobile = useIsMobile();
  // What this stage of the job is about decides which columns are worth space.
  const cols = VIEW_COLUMNS[view] ?? DEFAULT_COLS;
  const [search,         setSearch]         = useState(initialSearch ?? "");
  const [showFilters,    setShowFilters]    = useState(false);
  /**
   * Which devices are physically out at an outside workshop right now.
   *
   * Read here rather than carried on the job, because a transfer is its own
   * record with its own dates and can be closed without the job row changing
   * at all. Failing to load it costs a badge and nothing else, so it never
   * blocks the list.
   */
  const [openTransfers, setOpenTransfers] = useState<AgentTransfer[]>([]);

  useEffect(() => {
    let live = true;
    fetchOpenTransfers()
      .then(rows => { if (live) setOpenTransfers(rows); })
      .catch(() => { /* the badge is a nicety; a failed lookup must not empty the table */ });
    return () => { live = false; };
  }, []);

  /** The open transfer for a job, if the device is out at an agent. */
  const atAgent = (jobId: string) => openTransfers.find(t => t.jobId === jobId);

  const [priorityFilter, setPriorityFilter] = useState("All");
  const [brandFilter,    setBrandFilter]    = useState("All");
  const [dealerFilter,   setDealerFilter]   = useState("All");
  const [searchFocused,  setSearchFocused]  = useState(false);
  // Opened straight away when one was named, so the handoff ends where the
  // work is rather than one click short of it. A lazy initialiser rather than
  // an effect: this is the first render's state, not a reaction to it.
  const [detailsJob,     setDetailsJob]     = useJobSlot(
    () => (openJobId ? allJobs.find(j => j.id === openJobId) ?? null : null),
  );
  const [finishJob,      setFinishJob]      = useJobSlot();
  const [issueJobTarget, setIssueJobTarget] = useJobSlot();
  const [invoiceData,    setInvoiceData]    = useState<IssueInvoiceData | null>(null);
  const [cancelJob,      setCancelJob]      = useJobSlot();
  const [pickupJob,      setPickupJob]      = useJobSlot();
  const [intakeSlipJob,  setIntakeSlipJob]  = useJobSlot();
  const [labelJob,       setLabelJob]       = useJobSlot();
  // Daily/Weekly/Monthly, booked-date based — only surfaced on Issued and
  // Non-Issued for now. Defaults to All so the list isn't narrowed until the
  // cashier actually picks a range.
  const [dateFilter, setDateFilter] = useState<"All" | "Today" | "Week" | "Month">("All");
  // Narrow to work that has already broken its promise. A toggle rather than
  // another dropdown, because it is the one filter somebody reaches for in a
  // hurry and there is nothing to choose between — a job is late or it is not.
  const [lateOnly, setLateOnly] = useState(false);
  const showDateFilter = view === "Issued" || view === "Non-Issued";

  const filteredJobs = useMemo(() => allJobs.filter(j => {
    const q = search.toLowerCase();
    // The customer's number, digits only — see phoneMatches.
    const matchPhone = phoneMatches(search, j.phone);
    const matchView     = jobMatchesView(j, view);
    const matchSearch   = !search || matchPhone || j.customerName.toLowerCase().includes(q) || j.id.toLowerCase().includes(q) || (j.dealerJobNo ?? "").toLowerCase().includes(q) || j.model.toLowerCase().includes(q) || j.brand.toLowerCase().includes(q) || (findDealer(dealers, j)?.name ?? j.dealer ?? "").toLowerCase().includes(q);
    const matchPriority = priorityFilter === "All" || j.priority === priorityFilter;
    const matchBrand    = brandFilter === "All" || j.brand === brandFilter;
    const matchDealer   = dealerFilter === "All" || dealerKey(dealers, j) === dealerFilter;
    const matchDate      = dateFilter === "All" || isWithinDateFilter(j.createdAt, dateFilter);
    const matchLate      = !lateOnly || isOverdue(j);
    return matchView && matchSearch && matchPriority && matchBrand && matchDealer && matchDate && matchLate;
  }), [allJobs, view, search, priorityFilter, brandFilter, dealerFilter, dealers, dateFilter, lateOnly]);

  // Counted over the view's own jobs, not the filtered list — the number has
  // to stay the same while the filter it controls is switched on and off, or
  // it would drop to zero the moment somebody used it.
  const lateCount = useMemo(
    () => allJobs.filter(j => jobMatchesView(j, view) && isOverdue(j)).length,
    [allJobs, view],
  );

  // Sorting sits after filtering, so it orders what is actually on screen. The
  // accessors come straight off the column specs, which means a column added
  // later is sortable the moment it declares `sortOn` — no second list to keep
  // in step with this one.
  const { sorted: jobs, sort, toggle: toggleSort } = useTableSort(
    filteredJobs,
    useMemo(() => {
      const out: Record<string, (j: RepairJob) => SortValue> = {};
      for (const id of cols) {
        const on = COLUMNS[id].sortOn;
        if (on) out[id] = on;
      }
      return out;
    }, [cols]),
  );

  /**
   * Draw the list a page at a time.
   *
   * Opening All Jobs used to build a full row — status badges, cost cells that
   * each scan the parts requests, action buttons — for every job the shop has
   * ever booked, before the first one could be seen. With hundreds of jobs that
   * was a two-second blank. Now the first PAGE rows draw at once and the rest
   * follow as the list is scrolled toward the bottom.
   *
   * Only the drawing is paged: search, filters, sorting, the footer totals and
   * the exports all still work over every job. The count starts again whenever
   * the list itself changes, so a new search does not inherit a long scroll.
   */
  const PAGE = 50;
  const listKey = [view, search, priorityFilter, brandFilter, dealerFilter, dateFilter, lateOnly, sort?.key, sort?.dir].join("|");
  const [shown, setShown] = useState<{ key: string; count: number }>({ key: listKey, count: PAGE });
  const shownCount = shown.key === listKey ? shown.count : PAGE;
  const visibleJobs = jobs.slice(0, shownCount);
  const showMore = useCallback((all = false) => {
    setShown(s => ({ key: listKey, count: all ? Number.MAX_SAFE_INTEGER : (s.key === listKey ? s.count : PAGE) + PAGE }));
  }, [listKey]);
  // The sentinel row at the bottom: when it comes near the screen, draw more.
  // Re-attached every time more rows are added (it is keyed on the count), so
  // a tall screen that still shows it after a page keeps loading.
  const observerRef = useRef<IntersectionObserver | null>(null);
  const sentinelRef = useCallback((node: HTMLTableRowElement | null) => {
    observerRef.current?.disconnect();
    if (!node || typeof IntersectionObserver === "undefined") return;
    observerRef.current = new IntersectionObserver(entries => {
      if (entries.some(e => e.isIntersecting)) showMore();
    }, { rootMargin: "600px 0px" });
    observerRef.current.observe(node);
  }, [showMore]);

  // Column totals for the footer — only the columns currently shown that
  // actually declared a `sum`, over whatever rows are visible right now
  // (so the total tracks the search/filter/date state above it).
  const colSums = useMemo(() => {
    if (!showDateFilter) return {} as Partial<Record<ColId, number>>;
    const totals: Partial<Record<ColId, number>> = {};
    for (const id of cols) {
      const spec = COLUMNS[id];
      if (spec.sum) totals[id] = jobs.reduce((s, j) => s + spec.sum!(j), 0);
    }
    return totals;
  }, [cols, jobs, showDateFilter]);

  const handleFinish = (data: FinishJobData) => {
    const job = allJobs.find(j => j.id === finishJob!.id);
    updateJob(finishJob!.id, {
      status: data.jobStatus,
      advancePaid: data.advance,
      estimatedCost: data.totalPrice,
      jobWarranty: data.warranty || job?.jobWarranty,
    });
    setFinishJob(null);
  };

  const handleCancel = (reason: string) => {
    updateJob(cancelJob!.id, {
      status: "Cancelled",
      cancelReason: reason,
      cancelledAt: new Date().toISOString().slice(0, 10),
      cancelledBy: profile?.fullName?.trim() || "Cashier",
    });
    setCancelJob(null);
    setDetailsJob(null);
  };

  const handlePickup = (paidNow: number) => {
    if (paidNow > 0) {
      addEntry("in", `Cash — Repair Pickup (${pickupJob!.id})`, paidNow);
    }
    const job = allJobs.find(j => j.id === pickupJob!.id);
    const nowISO = new Date().toISOString();
    void updateJob(pickupJob!.id, {
      status: "Delivered",
      advancePaid: (job?.advancePaid ?? 0) + paidNow,
      // Without this the job is Delivered with no date of issue — the Issued
      // list then shows a dash where the collection date should be.
      handover: job?.handover ?? {
        collectedBy: job?.customerName ?? "Customer",
        relationship: "Owner",
        idVerified: false,
        balanceSettled: paidNow,
        paymentMethod: "Cash",
        handoverSignature: "",
        warrantyCardIssued: false,
        handedOverBy: "Cashier",
        handedOverAt: nowISO,
      },
    });
    void chargeAnyBalanceToCredit(pickupJob!.id);
    setPickupJob(null);
    setDetailsJob(null);
  };

  /**
   * Put whatever is still owed on a handed-over job onto the holder's credit
   * account.
   *
   * The database does this itself on the Delivered transition, so this call is
   * not what makes it happen — it is what makes it visible now rather than
   * after the next refresh. Both sides are idempotent per job, so the pair can
   * only ever produce one charge.
   *
   * Never allowed to throw. The phone is going back to its owner either way; a
   * charge that failed to appear is something to reconcile, an exception thrown
   * mid-handover is a customer standing at the counter watching an error.
   */
  const chargeAnyBalanceToCredit = async (jobId: string) => {
    try {
      await postJobToCredit(jobId);
    } catch {
      /* the Delivered trigger is the backstop */
    }
  };

  const openFinish    = (job: RepairJob) => { setDetailsJob(null); setFinishJob(job); };
  const openIssueJob  = (job: RepairJob) => { setDetailsJob(null); setIssueJobTarget(job); };
  const openCancel    = (job: RepairJob) => { setDetailsJob(null); setCancelJob(job); };
  const openPickup    = (job: RepairJob) => { setDetailsJob(null); setPickupJob(job); };
  const openIntakeSlip = (job: RepairJob) => { setDetailsJob(null); setIntakeSlipJob(job); };

  const handleIssueComplete = async (data: IssueFormData) => {
    // Same path the Instant Job form bills through — see lib/repair/issueJob.
    setInvoiceData(await issueJob(issueJobTarget!, data));
    setIssueJobTarget(null);
  };

  // Count stats (by shop-facing label)
  const stats = useMemo(() => {
    const notStarted = allJobs.filter(j => jobLabel(j) === "Not Started").length;
    const pending    = allJobs.filter(j => jobLabel(j) === "Pending").length;
    const nonIssued  = allJobs.filter(j => jobLabel(j) === "Non-Issued").length;
    return { notStarted, pending, nonIssued };
  }, [allJobs]);

  const tableRef  = useRef<HTMLDivElement>(null);
  // The totals table sits outside the scrolling body (so it can sit fixed
  // at the card's bottom — see the render below), which means it doesn't
  // scroll horizontally on its own; this keeps its columns tracking the
  // body's horizontal scroll position so they don't drift out of line with
  // the header/rows above when the table is wide enough to scroll sideways.
  const bodyScrollRef   = useRef<HTMLDivElement>(null);
  const footerScrollRef = useRef<HTMLDivElement>(null);
  const JOB_HEADERS = ["Job ID", "Dealer", "Customer", "Phone", "Brand", "Model", "Issue", "Technician", "Status", "Priority", "Est. Cost (Rs.)", "Advance (Rs.)"];
  const jobRows     = () => jobs.map(j => [j.id, findDealer(dealers, j)?.name ?? j.dealer ?? IN_HOUSE_DEALER, j.customerName, j.phone, j.brand, j.model, j.issue, j.technician, j.status, j.priority, j.estimatedCost, j.advancePaid]);
  const jobFilename = `repair-jobs-${new Date().toISOString().slice(0, 10)}`;

  return (
    <div ref={tableRef} style={{ display: "flex", flexDirection: "column", gap: 16, flex: 1, minHeight: 0 }}>

      {/* Quick stat chips */}
      {view === "All" && (
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          {[
            { label: "Not Started",      value: stats.notStarted, color: "#fbbf24" },
            { label: "Pending (paused)", value: stats.pending,    color: "#f59e0b" },
            { label: "Awaiting pickup",  value: stats.nonIssued,  color: "#a78bfa" },
          ].map(({ label, value, color }) => (
            <div key={label} style={{ display: "flex", alignItems: "center", gap: 6, padding: "5px 12px", borderRadius: 8, background: "var(--bg-card)", border: "1px solid var(--border)" }}>
              <span style={{ width: 7, height: 7, borderRadius: "50%", background: color, display: "inline-block" }} />
              <span style={{ fontSize: 12, color: "var(--text-secondary)", fontFamily: "'Plus Jakarta Sans', sans-serif" }}>{label}</span>
              <span style={{ fontSize: 12, fontWeight: 700, color, fontFamily: "'Plus Jakarta Sans', sans-serif" }}>{value}</span>
            </div>
          ))}
        </div>
      )}

      {/* Toolbar */}
      <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
        {/* Row 1: Section card (when supplied) + Search + Filters, one row —
            same idea as New Repair's step indicator sharing its header row
            instead of each stacking as its own. */}
        <div style={{ display: "flex", flexDirection: isMobile ? "column" : "row", alignItems: isMobile ? "stretch" : "center", gap: 12 }}>
          {Icon && (
            <div style={{ display: "flex", alignItems: "center", gap: 10, padding: "14px 18px", background: "var(--bg-card)", border: "1px solid var(--border)", borderRadius: 14, width: "fit-content", flexShrink: 0 }}>
              <div style={{ width: 34, height: 34, borderRadius: 9, background: "var(--accent-dim)", border: "1px solid var(--accent-glow)", display: "flex", alignItems: "center", justifyContent: "center", color: "var(--accent)" }}>
                <Icon size={15} strokeWidth={2.2} />
              </div>
              <div>
                <h2 className="heading" style={{ fontSize: 15, color: "var(--text-primary)" }}>{title}</h2>
                {description && <p style={{ fontSize: 12, color: "var(--text-muted)", marginTop: 1 }}>{description}</p>}
              </div>
            </div>
          )}
          <div style={{ display: "flex", alignItems: "center", gap: 8, flex: 1, minWidth: 0 }}>
            <div style={{ position: "relative", flex: 1 }}>
              <Search size={14} style={{ position: "absolute", left: 12, top: "50%", transform: "translateY(-50%)", color: searchFocused ? "var(--accent)" : "var(--text-muted)", transition: "color 0.18s", pointerEvents: "none" }} />
              <input value={search} onChange={(e) => setSearch(e.target.value)} onFocus={() => setSearchFocused(true)} onBlur={() => setSearchFocused(false)}
                placeholder="Job no., dealer no., name, phone, device…"
                style={{ width: "100%", background: "var(--bg-card)", border: `1px solid ${searchFocused ? "var(--accent)" : "var(--border)"}`, borderRadius: 10, padding: "10px 14px 10px 36px", fontSize: 13.5, color: "var(--text-primary)", outline: "none", fontFamily: "'Plus Jakarta Sans', sans-serif", transition: "border-color 0.18s" }} />
            </div>
            {/* Daily/Weekly/Monthly — booked-date range, Issued & Non-Issued only for now. */}
            {showDateFilter && (
              <div style={{ display: "flex", gap: 2, padding: 3, borderRadius: 10, border: "1px solid var(--border)", background: "var(--bg-card)", flexShrink: 0 }}>
                {(["All", "Today", "Week", "Month"] as const).map(r => (
                  <button key={r} onClick={() => setDateFilter(r)}
                    style={{
                      padding: "7px 11px", borderRadius: 7, fontSize: 12, fontWeight: dateFilter === r ? 700 : 400,
                      border: "none", background: dateFilter === r ? "var(--accent-dim)" : "transparent",
                      color: dateFilter === r ? "var(--accent)" : "var(--text-secondary)",
                      cursor: "pointer", fontFamily: "'Plus Jakarta Sans', sans-serif", transition: "all 0.15s", whiteSpace: "nowrap",
                    }}>
                    {r === "All" ? "All" : r === "Today" ? "Daily" : r === "Week" ? "Weekly" : "Monthly"}
                  </button>
                ))}
              </div>
            )}
            <button onClick={() => setShowFilters(!showFilters)}
              style={{ display: "flex", alignItems: "center", gap: 7, padding: "10px 14px", borderRadius: 10, border: `1px solid ${showFilters ? "var(--accent-glow)" : "var(--border)"}`, background: showFilters ? "var(--accent-dim)" : "var(--bg-card)", color: showFilters ? "var(--accent)" : "var(--text-secondary)", fontSize: 13, cursor: "pointer", fontFamily: "'Plus Jakarta Sans', sans-serif", transition: "all 0.18s", whiteSpace: "nowrap" }}>
              <Filter size={14} />{!isMobile && "Filters"}
              <ChevronDown size={13} style={{ transform: showFilters ? "rotate(180deg)" : "rotate(0deg)", transition: "transform 0.2s" }} />
            </button>
          </div>
        </div>
        {/* Row 2: Count + Export */}
        <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
          <span style={{ fontSize: 12, padding: "4px 12px", borderRadius: 8, background: "var(--bg-card)", border: "1px solid var(--border)", color: "var(--text-secondary)", whiteSpace: "nowrap" }}>
            {jobs.length} {jobs.length === 1 ? "job" : "jobs"}
          </span>

          {/* Only when there is something late. A permanent "0 overdue" chip is
              a thing to stop reading, and then the day it says 5 nobody sees
              it either. */}
          {lateCount > 0 && (
            <button
              onClick={() => setLateOnly(v => !v)}
              title={lateOnly ? "Show every job again" : "Show only the jobs past their promised date"}
              style={{
                display: "flex", alignItems: "center", gap: 6, fontSize: 12, padding: "4px 12px",
                borderRadius: 8, cursor: "pointer", whiteSpace: "nowrap", fontWeight: 700,
                fontFamily: "'Plus Jakarta Sans', sans-serif",
                color: "#f87171",
                background: lateOnly ? "rgba(248,113,113,0.16)" : "rgba(248,113,113,0.08)",
                border: `1px solid rgba(248,113,113,${lateOnly ? "0.6" : "0.3"})`,
              }}
            >
              <AlertCircle size={12} />{lateCount} overdue{lateOnly ? " · showing" : ""}
            </button>
          )}
          <div style={{ marginLeft: "auto" }}>
            <ExportButtons
              onPdf={()   => exportToPdf("Repair Jobs", JOB_HEADERS, jobRows(), jobFilename)}
              onExcel={()  => exportToExcel(jobFilename, "Repair Jobs", JOB_HEADERS, jobRows())}
              onPng={() => { if (!tableRef.current) return; return exportToPng(tableRef.current, jobFilename); }}
            />
          </div>
        </div>
      </div>

      {showFilters && (
        <div style={{ background: "var(--bg-card)", border: "1px solid var(--border)", borderRadius: 12, padding: "16px 20px", display: "flex", gap: 20, alignItems: "flex-end", flexWrap: "wrap" }}>
          <div>
            <label style={{ fontSize: 11, color: "var(--text-muted)", fontWeight: 600, letterSpacing: "0.06em", textTransform: "uppercase" as const, fontFamily: "'Plus Jakarta Sans', sans-serif", display: "block", marginBottom: 6 }}>Priority</label>
            <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
              {["All", "Low", "Normal", "High", "Urgent"].map(p => (
                <button key={p} onClick={() => setPriorityFilter(p)} style={{ padding: "5px 12px", borderRadius: 8, fontSize: 12, border: `1px solid ${priorityFilter === p ? "var(--accent-glow)" : "var(--border)"}`, background: priorityFilter === p ? "var(--accent-dim)" : "transparent", color: priorityFilter === p ? "var(--accent)" : "var(--text-secondary)", cursor: "pointer", fontFamily: "'Plus Jakarta Sans', sans-serif", transition: "all 0.15s" }}>{p}</button>
              ))}
            </div>
          </div>
          <div>
            <label style={{ fontSize: 11, color: "var(--text-muted)", fontWeight: 600, letterSpacing: "0.06em", textTransform: "uppercase" as const, fontFamily: "'Plus Jakarta Sans', sans-serif", display: "block", marginBottom: 6 }}>Brand</label>
            <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
              {["All", "Apple", "Samsung", "Xiaomi", "Oppo", "OnePlus", "Huawei"].map(b => (
                <button key={b} onClick={() => setBrandFilter(b)} style={{ padding: "5px 12px", borderRadius: 8, fontSize: 12, border: `1px solid ${brandFilter === b ? "var(--accent-glow)" : "var(--border)"}`, background: brandFilter === b ? "var(--accent-dim)" : "transparent", color: brandFilter === b ? "var(--accent)" : "var(--text-secondary)", cursor: "pointer", fontFamily: "'Plus Jakarta Sans', sans-serif", transition: "all 0.15s" }}>{b}</button>
              ))}
            </div>
          </div>
          <div>
            <label style={{ fontSize: 11, color: "var(--text-muted)", fontWeight: 600, letterSpacing: "0.06em", textTransform: "uppercase" as const, fontFamily: "'Plus Jakarta Sans', sans-serif", display: "block", marginBottom: 6 }}>Dealer</label>
            <select
              value={dealerFilter}
              onChange={(e) => setDealerFilter(e.target.value)}
              style={{ padding: "6px 12px", borderRadius: 8, fontSize: 12, border: `1px solid ${dealerFilter === "All" ? "var(--border)" : "var(--accent-glow)"}`, background: dealerFilter === "All" ? "transparent" : "var(--accent-dim)", color: dealerFilter === "All" ? "var(--text-secondary)" : "var(--accent)", cursor: "pointer", fontFamily: "'Plus Jakarta Sans', sans-serif", minWidth: 190 }}
            >
              <option value="All">All dealers</option>
              {dealers.map(d => <option key={d.id} value={dealerKey(dealers, d.name)}>{d.name}</option>)}
            </select>
          </div>
          <button onClick={() => { setPriorityFilter("All"); setBrandFilter("All"); setDealerFilter("All"); setLateOnly(false); }} style={{ padding: "6px 14px", borderRadius: 8, fontSize: 12, border: "1px solid var(--border)", background: "transparent", color: "var(--text-muted)", cursor: "pointer", fontFamily: "'Plus Jakarta Sans', sans-serif" }}>Clear</button>
        </div>
      )}

      {/* ── Devices out at an outside workshop ────────────────────────────
          A panel rather than only a badge on the rows, because "which of our
          phones are not in the building, with who, and since when" is a
          question about the set, not about any one job. Answering it off the
          table meant reading every row looking for a purple badge.

          Fed from allJobs rather than the filtered list: it answers what is
          out of the building, and a search for one customer's name must not
          make the other eleven phones look like they came back.

          Only on the tabs where live work lives. On Issued or Cancelled it
          would be a panel about devices that have nothing to do with the list
          underneath it. */}
      {["New", "Not Started", "Started", "Pending", "All"].includes(view) && (
        <AgentsOutPanel
          transfers={openTransfers}
          jobs={allJobs}
          onOpenJob={setDetailsJob}
          footnote="A device is marked back in on the technician side, under At Repair Agents, with what the agent charged."
        />
      )}

      {/* Table — bounded to the remaining space; the header row stays pinned
          via position: sticky rather than scrolling out of view with the
          rows. On Issued/Non-Issued, the totals table below is a genuinely
          separate table sitting outside the scrolling area rather than a
          sticky <tfoot> — a sticky element only holds at an edge once
          scrolling would otherwise carry it past that edge, so on a short
          list (nothing to scroll) it just sat in normal flow right after
          the last row instead of at the card's true bottom. A real sibling
          table has no such condition: it's always the last thing in the
          card. Both tables share a table-layout: fixed colgroup (COL_WIDTHS)
          so their columns line up — table-layout: auto sizes each table's
          columns from only its own content, so two independent auto tables
          never stay aligned. */}
      {(() => {
        const colGroup = showDateFilter ? (
          <colgroup>
            {cols.map(id => <col key={id} style={{ width: COL_WIDTHS[id] ?? 120 }} />)}
            <col style={{ width: ACTION_COL_WIDTH }} />
          </colgroup>
        ) : null;

        const mainTable = (
          <table style={{ width: "100%", borderCollapse: "collapse", minWidth: 900, tableLayout: showDateFilter ? "fixed" : "auto" }}>
            {colGroup}
            <thead>
              <tr style={{ borderBottom: "1px solid var(--border)" }}>
                {cols.map(id => (
                  <SortHeader
                    key={id}
                    label={COLUMNS[id].label}
                    sortKey={id}
                    sort={sort}
                    onSort={toggleSort}
                    sortable={!!COLUMNS[id].sortOn}
                    align={COLUMNS[id].align ?? "left"}
                    style={{ position: "sticky", top: 0, zIndex: 1, padding: "12px 14px", fontSize: 11, color: "var(--text-secondary)", fontWeight: 600, letterSpacing: "0.07em", textTransform: "uppercase" as const, whiteSpace: "nowrap", fontFamily: "'Plus Jakarta Sans', sans-serif", background: "var(--bg-secondary)" }}
                  />
                ))}
                <th style={{ position: "sticky", top: 0, zIndex: 1, padding: "12px 14px", background: "var(--bg-secondary)" }}></th>
              </tr>
            </thead>
            <tbody>
              {jobs.length === 0 ? (
                <tr><td colSpan={cols.length + 1} style={{ padding: "48px 16px", textAlign: "center", color: "var(--text-muted)", fontSize: 13 }}>No jobs found</td></tr>
              ) : visibleJobs.map((job, i) => {
                const sc = statusConfig[job.status];
                const StatusIcon = sc.icon;
                const label = jobLabel(job);
                const meta = VIEW_META[label as Exclude<RepairView, "All">] ?? sc;
                const balance = jobBalance(job);
                return (
                  <tr key={job.id} style={{ borderBottom: i < visibleJobs.length - 1 || jobs.length > visibleJobs.length ? "1px solid var(--border)" : "none", transition: "background 0.15s" }}
                    onMouseEnter={(e) => (e.currentTarget as HTMLTableRowElement).style.background = "var(--bg-card-hover)"}
                    onMouseLeave={(e) => (e.currentTarget as HTMLTableRowElement).style.background = "transparent"}>
                    {cols.map(id => (
                      <td key={id} style={{ padding: "13px 14px", textAlign: COLUMNS[id].align ?? "left", whiteSpace: "nowrap", verticalAlign: "top" }}>
                        {id === "status" ? (
                          // The outcome rides with the status rather than only
                          // in the money columns: "Non-Issued" is a stage, and
                          // it says nothing about whether the phone was fixed,
                          // returned, or done for free. Every view carries the
                          // status column, so this is the one place the answer
                          // is always visible.
                          <div style={{ display: "flex", alignItems: "center", gap: 5, flexWrap: "wrap" }}>
                            <span style={{ display: "inline-flex", alignItems: "center", gap: 5, padding: "4px 10px", borderRadius: 8, background: meta.bg, border: `1px solid ${meta.border}`, color: meta.color, fontSize: 11, fontWeight: 600, whiteSpace: "nowrap" }}>
                              <StatusIcon size={9} strokeWidth={2.5} />{label}
                            </span>
                            {agentBadge(atAgent(job.id))}
                            {outcomeBadge(job)}
                          </div>
                        ) : COLUMNS[id].render(job)}
                      </td>
                    ))}
                    <td style={{ padding: "13px 14px" }}>
                      <div style={{ display: "flex", gap: 5, alignItems: "center" }}>
                        {/* Only a job actually still waiting for pickup, and
                            only a Mano Mobile customer — an outside dealer's
                            job has no end customer of ours to text. */}
                        {job.status === "Completed" && isInHouseDealer(dealers, job) && (
                          <button onClick={(e) => { e.stopPropagation(); sendReminder(job); }}
                            title="Send pickup reminder SMS"
                            style={{ width: 28, height: 28, borderRadius: 7, border: `1px solid ${daysWaiting(job) >= 7 ? "rgba(248,113,113,0.4)" : "var(--border)"}`, background: "transparent", color: daysWaiting(job) >= 7 ? "#f87171" : "var(--text-muted)", cursor: "pointer", display: "flex", alignItems: "center", justifyContent: "center", transition: "all 0.15s" }}
                            onMouseEnter={e => { (e.currentTarget as HTMLButtonElement).style.borderColor = "#f87171"; (e.currentTarget as HTMLButtonElement).style.color = "#f87171"; (e.currentTarget as HTMLButtonElement).style.background = "rgba(248,113,113,0.08)"; }}
                            onMouseLeave={e => { const w = daysWaiting(job) >= 7; (e.currentTarget as HTMLButtonElement).style.borderColor = w ? "rgba(248,113,113,0.4)" : "var(--border)"; (e.currentTarget as HTMLButtonElement).style.color = w ? "#f87171" : "var(--text-muted)"; (e.currentTarget as HTMLButtonElement).style.background = "transparent"; }}>
                            <BellRing size={12} />
                          </button>
                        )}
                        <button onClick={() => setIntakeSlipJob(job)}
                          title="Print intake slip"
                          style={{ width: 28, height: 28, borderRadius: 7, border: "1px solid var(--border)", background: "transparent", color: "var(--text-muted)", cursor: "pointer", display: "flex", alignItems: "center", justifyContent: "center", transition: "all 0.15s" }}
                          onMouseEnter={e => { (e.currentTarget as HTMLButtonElement).style.borderColor = "var(--border-active)"; (e.currentTarget as HTMLButtonElement).style.color = "var(--text-primary)"; }}
                          onMouseLeave={e => { (e.currentTarget as HTMLButtonElement).style.borderColor = "var(--border)"; (e.currentTarget as HTMLButtonElement).style.color = "var(--text-muted)"; }}>
                          <FileText size={12} />
                        </button>
                        <button onClick={() => setLabelJob(job)}
                          title="Print barcode label"
                          style={{ width: 28, height: 28, borderRadius: 7, border: "1px solid var(--border)", background: "transparent", color: "var(--text-muted)", cursor: "pointer", display: "flex", alignItems: "center", justifyContent: "center", transition: "all 0.15s" }}
                          onMouseEnter={e => { (e.currentTarget as HTMLButtonElement).style.borderColor = "var(--border-active)"; (e.currentTarget as HTMLButtonElement).style.color = "var(--text-primary)"; }}
                          onMouseLeave={e => { (e.currentTarget as HTMLButtonElement).style.borderColor = "var(--border)"; (e.currentTarget as HTMLButtonElement).style.color = "var(--text-muted)"; }}>
                          <Tag size={12} />
                        </button>
                        <button onClick={() => setDetailsJob(job)}
                          title="View details"
                          style={{ width: 28, height: 28, borderRadius: 7, border: "1px solid var(--border)", background: "transparent", color: "var(--text-muted)", cursor: "pointer", display: "flex", alignItems: "center", justifyContent: "center", transition: "all 0.15s" }}
                          onMouseEnter={e => { (e.currentTarget as HTMLButtonElement).style.borderColor = "var(--accent-glow)"; (e.currentTarget as HTMLButtonElement).style.color = "var(--accent)"; (e.currentTarget as HTMLButtonElement).style.background = "var(--accent-dim)"; }}
                          onMouseLeave={e => { (e.currentTarget as HTMLButtonElement).style.borderColor = "var(--border)"; (e.currentTarget as HTMLButtonElement).style.color = "var(--text-muted)"; (e.currentTarget as HTMLButtonElement).style.background = "transparent"; }}>
                          <MoreHorizontal size={14} />
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}
              {jobs.length > visibleJobs.length && (
                <tr key={`more-${shownCount}`} ref={sentinelRef}>
                  <td colSpan={cols.length + 1} style={{ padding: "14px 16px", textAlign: "center", fontSize: 12.5, color: "var(--text-muted)", fontFamily: "'Plus Jakarta Sans', sans-serif" }}>
                    Showing {visibleJobs.length} of {jobs.length} jobs · scroll for more
                    <button
                      onClick={() => showMore(true)}
                      style={{ marginLeft: 10, padding: "4px 10px", borderRadius: 7, border: "1px solid var(--border)", background: "transparent", color: "var(--text-secondary)", fontSize: 12, fontWeight: 600, cursor: "pointer", fontFamily: "'Plus Jakarta Sans', sans-serif" }}
                    >
                      Show all
                    </button>
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        );

        if (!showDateFilter) {
          return (
            <div className="table-scroll" style={{ background: "var(--bg-card)", border: "1px solid var(--border)", borderRadius: 14, flex: 1, minHeight: 0, overflowY: "auto" }}>
              {mainTable}
            </div>
          );
        }

        return (
          <div style={{ background: "var(--bg-card)", border: "1px solid var(--border)", borderRadius: 14, flex: 1, minHeight: 0, display: "flex", flexDirection: "column", overflow: "hidden" }}>
            <div
              ref={bodyScrollRef}
              className="table-scroll"
              style={{ flex: 1, minHeight: 0, overflowY: "auto" }}
              onScroll={e => { if (footerScrollRef.current) footerScrollRef.current.scrollLeft = e.currentTarget.scrollLeft; }}
            >
              {mainTable}
            </div>
            {/* No scrollbar of its own — its horizontal position is driven
                by the body's scroll above, so the totals stay lined up
                under their columns even when the table is wide enough to
                scroll sideways. */}
            <div ref={footerScrollRef} style={{ overflowX: "hidden", flexShrink: 0 }}>
              <table style={{ width: "100%", borderCollapse: "collapse", minWidth: 900, tableLayout: "fixed" }}>
                {colGroup}
                <tfoot>
                  <tr style={{ borderTop: "2px solid var(--border)" }}>
                    {cols.map((id, i) => (
                      <td key={id} style={{
                        padding: "12px 14px",
                        textAlign: COLUMNS[id].align ?? "left", fontSize: 12, fontWeight: 700,
                        color: "var(--text-primary)", background: "var(--bg-secondary)",
                        whiteSpace: "nowrap", fontFamily: "'Plus Jakarta Sans', sans-serif",
                      }}>
                        {i === 0 ? `Total (${jobs.length})` : colSums[id] !== undefined ? rs(colSums[id]!) : ""}
                      </td>
                    ))}
                    <td style={{ background: "var(--bg-secondary)" }} />
                  </tr>
                </tfoot>
              </table>
            </div>
          </div>
        );
      })()}

      {/* Modals */}
      {detailsJob && (
        <JobDetailsModal
          job={detailsJob}
          onClose={() => setDetailsJob(null)}
          onFinishJob={() => openFinish(detailsJob)}
          onIssueJob={() => openIssueJob(detailsJob)}
          onCancelJob={() => openCancel(detailsJob)}
          // An admin cashier is the senior person at the counter; the switch
          // below is for limiting the others, not them.
          mayCancel={can("canCancelJobs") || isAdminCashier}
          mayCancelAny={isAdminCashier}
          // Both gates: the admin-cashier tick, and the permission that can be
          // taken away from one person without taking Admin Control with it.
          mayEdit={isAdminCashier && can("canEditJobs")}
          onSave={async patch => {
            const res = await updateJob(detailsJob.id, patch);
            if (!res.ok) throw new Error(res.error ?? "Could not save the changes.");
          }}
          onPickup={() => openPickup(detailsJob)}
          onPrintSlip={() => openIntakeSlip(detailsJob)}
        />
      )}
      {finishJob && <FinishJobModal job={finishJob} onClose={() => setFinishJob(null)} onFinish={handleFinish} />}
      {issueJobTarget && <IssueJobModal job={issueJobTarget} onClose={() => setIssueJobTarget(null)} onIssued={handleIssueComplete} />}
      {invoiceData && <RepairInvoicePreview data={invoiceData} onClose={() => setInvoiceData(null)} />}
      {cancelJob && <CancelJobModal job={cancelJob} onClose={() => setCancelJob(null)} onCancel={handleCancel} />}
      {pickupJob && <PickupModal job={pickupJob} onClose={() => setPickupJob(null)} onConfirm={handlePickup} />}
      {intakeSlipJob && <IntakeSlipModal job={intakeSlipJob} onClose={() => setIntakeSlipJob(null)} />}
      {labelJob && (
        <BarcodeLabelModal
          variant="repair"
          jobId={labelJob.id}
          dealerJobNo={labelJob.dealerJobNo}
          outsideDealer={!isInHouseDealer(dealers, labelJob)}
          code={labelJob.id}
          title={`${labelJob.brand} ${labelJob.model}`.trim()}
          subtitle={labelJob.customerName}
          phone={isInHouseDealer(dealers, labelJob) ? labelJob.phone : undefined}
          fault={labelJob.issue}
          imei={labelJob.imei}
          passcode={labelJob.passcodeType !== "None" ? labelJob.devicePasscode : undefined}
          onClose={() => setLabelJob(null)}
        />
      )}
    </div>
  );
}
