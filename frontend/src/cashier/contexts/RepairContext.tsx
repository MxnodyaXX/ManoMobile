"use client";

import { createContext, useContext, useEffect, useState, useCallback, useMemo, useRef, ReactNode, type Dispatch, type SetStateAction } from "react";
import { isSupabaseConfigured } from "@/lib/supabase/client";
import { notifyJobEvent } from "@/lib/sms/notify";
import type { JobSmsEvent } from "@/lib/sms/templates";
import { notifyJobEmail } from "@/lib/email/notify";
import { rulesForTechnician } from "@/lib/settings/staffRules";
import { fetchJobs, fetchDealers, insertJob, patchJob, upsertDealer, deleteDealer, claimJob as claimJobRow, UNASSIGNED_TECHNICIAN } from "@/lib/repair/api";
import { fetchAgentCostsByJob } from "@/lib/repair/agents";
import { useRealtimeTable } from "@/lib/supabase/useRealtime";

// ─── Types ────────────────────────────────────────────────────────────────────

/** Mirrors the job_priority enum in the database. */
export type JobPriority = "Low" | "Normal" | "High" | "Urgent";

/**
 * How a repair ended.
 *
 * "Cash Return" is not a variation of "Return". A Return means the shop is not
 * taking the customer's money; a Cash Return means it is giving back money
 * already taken — a movement out of the till, which has to be authorised,
 * recorded and reconciled. Merged, a shop cannot tell the jobs it simply did
 * not bill from the jobs it owes cash on.
 */
export type CompletionType = "Normal" | "Return" | "FOC" | "Cash Return";

export type JobStatus = "Non-Issued" | "Issued" | "Pending" | "Completed" | "Delivered" | "Cancelled";

export type ConditionGrade = "Pristine" | "Good" | "Worn" | "Damaged";

export interface DeviceConditionMap {
  front: ConditionGrade;
  back: ConditionGrade;
  frame: ConditionGrade;
  camera: ConditionGrade;
  ports: ConditionGrade;
  buttons: ConditionGrade;
  notes?: string;
}

export type ApprovalChannel = "In-store" | "SMS" | "WhatsApp" | "Phone" | "Online";

export interface EstimateApproval {
  amount: number;
  approvedBy: string;
  channel: ApprovalChannel;
  signature?: string;   // base64 if in-store
  reference?: string;   // message id / call note
  approvedAt: string;   // ISO
  recordedByStaff: string;
}

export interface HandoverRecord {
  collectedBy: string;
  relationship?: string;
  idVerified: boolean;
  balanceSettled: number;
  paymentMethod?: "Cash" | "Card" | "Bank Transfer" | "Online";
  releaseWithBalanceOverride?: { approvedByStaff: string; reason: string };
  handoverSignature: string;   // base64
  warrantyCardIssued: boolean;
  handedOverBy: string;
  handedOverAt: string;        // ISO — warranty clock starts here
}

export interface RepairJob {
  id: string;
  customerName: string;
  phone: string;
  /** Optional. Most walk-ins give only a phone number, which is fine — no
   *  address simply means this customer gets SMS and no email. */
  customerEmail?: string;
  brand: string;
  model: string;
  issue: string;
  technician: string;
  status: JobStatus;
  priority: JobPriority;
  estimatedCost: number;
  advancePaid: number;
  /**
   * When the intake advance was handed back, or null.
   *
   * advancePaid is deliberately NOT reduced when this is set: Rs. 5,000 was
   * received, and that stays true after Rs. 5,000 goes back. The two figures
   * together are the transaction trail; one figure quietly edited down is not.
   * The amount, reason and CR- reference live in cash_returns.
   */
  advanceRefundedOn?: string | null;
  /**
   * What the shop owes back on a Cash Return job, as set by the technician.
   *
   * Owed, not paid. The technician decides money should go back and how much;
   * they are not holding the till, so the payment itself is a separate act by
   * a cashier. Everything downstream — the jobs list, Sales Management,
   * billing, the accounts — reads this one field rather than keeping a second
   * refund record in step with it.
   */
  cashReturnAmount?: number | null;
  /** The earlier repair this job repeats, when it is a re-job. */
  rejobOf?: string | null;
  /**
   * The invoice this job was billed on, set when the sale is recorded.
   *
   * Read-only here: it is stamped by the sales path, and several jobs share
   * one number whenever they were billed together — which is exactly what
   * makes an invoice-wise view of repair income possible.
   */
  invoiceNo?: string | null;
  /**
   * Why the model number and IMEI could not be read, when they could not be.
   *
   * The point is to tell two blanks apart: "nobody has looked yet", which
   * somebody should chase, and "this was looked at and cannot be known", which
   * is settled. Without it the second keeps getting re-opened, and a technician
   * pushed to fill the box invents a model number — harder to undo than an
   * empty one, because it looks like data.
   */
  deviceUnidentifiedReason?: string | null;
  /**
   * How the job entered the system — not what kind of repair it is.
   *
   * "Instant" means the work was finished before anyone typed it in, so the
   * assignment and progress steps were skipped. "Backdated" means the work
   * finished before this system existed for it — a job book entry typed in
   * later, carrying its own received and completed dates.
   *
   * Everything downstream treats both as the ordinary jobs they are; this only
   * records which door each came through.
   */
  creationType?: "Normal" | "Instant" | "Backdated";
  createdAt: string;
  estimatedCompletion: string;

  /**
   * A customer chasing this repair.
   *
   * Written by the counter when somebody walks in or rings to ask, read by the
   * bench until it is acknowledged. Two timestamps rather than a flag so a
   * second question after the first was seen is not silently dropped — see
   * migration 20260909000042 and lib/repair/inquiry.
   */
  inquiryAt?: string | null;
  inquiryBy?: string | null;
  inquiryNote?: string | null;
  inquirySeenAt?: string | null;
  inquiryCount?: number | null;
  imei?: string;
  modelNumber?: string;          // device model number (e.g. M2006C3LMG) — maps to model
  jobWarranty?: string;          // @deprecated — superseded by WarrantyContext (warrantyId)
  warrantyId?: string;           // FK into WarrantyContext
  /** How the current technician got the job — drives repair_assignments.assignment_type. */
  assignmentSource?: "Assigned" | "Self-Taken";
  /**
   * How the job finished. Set when it is completed.
   *   Normal - repaired and charged as quoted
   *   Return - could not be repaired; device goes back unrepaired
   *   FOC    - repaired, no charge
   */
  completionType?: CompletionType;
  dealer?: string;               // dealer name as recorded at intake (printed on slips)
  dealerId?: number;             // FK into the managed dealer registry
  /** The job number on the originating dealer's docket, when the device came
   *  from another shop. Unique per dealer, not globally — our own `id` stays
   *  the key everything else points at. */
  dealerJobNo?: string;
  /** Part of the bill the shop gave up on at handover. Reduces what is owed
    *  without pretending it was paid or that the price was lower. */
  writtenOff?: number;
  /** Paid since handover through the customer's credit account, worked out
   *  from the invoice (see lib/repair/creditSettled). Never stored. */
  settledOnCredit?: number;
  /** False when the customer asked for no messages about this job. Anything
   *  else, including a job from before the question existed, means yes. */
  sendSms?: boolean;
  cancelReason?: string;
  cancelledAt?: string;          // ISO date the job was cancelled
  cancelledBy?: string;          // who requested / actioned the cancellation
  receivedItems?: string[];

  // Work-state timestamps & technician hand-back (used on receipts)
  startedAt?: string;            // when the repair was started (Started)
  pauseReason?: string;          // why the job is paused (Pending)
  pausedAt?: string;             // ISO when paused
  completedAt?: string;          // ISO when the repair was finished (Non-Issued)
  partsUsed?: string[];          // parts consumed in the repair
  /** Labour cost recorded at completion, from the technician's rate at that
   *  moment. Absent on jobs finished before labour costing existed. */
  labourCost?: number;
  /** An Admin's rough cost (parts + technician, never agent) for a job that
   *  was finished with no costs recorded. Used for profit only when the job has
   *  no issued parts and no labourCost. */
  estimatedRepairCost?: number;
  estimatedRepairCostAt?: string;
  techRemarks?: string;          // technician's job remarks / work summary
  futureFaults?: string;         // future faults the technician identified

  // Intake evidence & consent
  cosmeticCondition?: DeviceConditionMap;
  intakePhotos?: string[];       // base64 captured at drop-off
  passcodeType?: "PIN" | "Pattern" | "Password" | "None" | "Provided Separately";
  devicePasscode?: string;       // demo only — would be encrypted at rest in production
  customerConsentSignature?: string;   // base64 PNG signed at intake
  termsVersionAccepted?: string;

  // Estimate & approval
  originalEstimate?: number;     // first quote at intake
  revisedEstimate?: number;      // technician's post-diagnosis quote
  approval?: EstimateApproval;

  // Handover
  handover?: HandoverRecord;
}

/**
 * A repair dealer — the shop / partner that hands a device in for repair.
 * Managed from Admin Control → Repair Dealers and selected at intake (step 1
 * of New Repair).
 */
export interface RepairDealer {
  id: number;
  name: string;
  address: string;
  contact: string;
  joinedAt: string;   // YYYY-MM-DD — the date the dealer joined
  remarks?: string;
  /** The shop itself (walk-in customers). Its jobs print as a job receipt,
   *  not as a sales invoice billed to a dealer. */
  inHouse?: boolean;
}

// ─── No seed data ─────────────────────────────────────────────────────────────
// Jobs and dealers come from Supabase only. The demo records that used to live
// here were removed so nothing fictional can ever appear in the system; with no
// backend configured the lists are simply empty and the UI says so.

/** The shop's own name — used when a job carries no dealer at all. */
export const IN_HOUSE_DEALER = "MANO MOBILE CENTRE";

/**
 * Resolve the managed dealer record for anything that carries a dealer —
 * a job, an invoice row, a plain name. Matches on id first (survives renames),
 * then on name (case-insensitive), so jobs saved before the registry existed
 * still resolve.
 */
export function findDealer(
  dealers: RepairDealer[],
  ref: { dealerId?: number; dealer?: string } | string | undefined,
): RepairDealer | undefined {
  if (!ref) return undefined;
  const { dealerId, dealer } = typeof ref === "string" ? { dealerId: undefined, dealer: ref } : ref;
  if (dealerId !== undefined) {
    const byId = dealers.find(d => d.id === dealerId);
    if (byId) return byId;
  }
  const name = dealer?.trim().toLowerCase();
  if (!name) return undefined;
  return dealers.find(d => d.name.trim().toLowerCase() === name);
}

/**
 * A stable comparison key for "is this the same dealer?" — collapses the
 * registry record, a job's stored name, and legacy spellings ("MANO MOBILE"
 * vs "MANO MOBILE CENTRE") onto one value.
 */
export function dealerKey(
  dealers: RepairDealer[],
  ref: { dealerId?: number; dealer?: string } | string | undefined,
): string {
  if (isInHouseDealer(dealers, ref)) return "@in-house";
  const match = findDealer(dealers, ref);
  const name = match?.name ?? (typeof ref === "string" ? ref : ref?.dealer) ?? "";
  return name.trim().toLowerCase();
}

/**
 * Is this the shop's own work (rather than a partner dealer's)? Driven by the
 * registry's `inHouse` flag, with a name fallback for legacy job records that
 * stored "MANO MOBILE" before dealers were managed.
 */
export function isInHouseDealer(
  dealers: RepairDealer[],
  ref: { dealerId?: number; dealer?: string } | string | undefined,
): boolean {
  const match = findDealer(dealers, ref);
  if (match) return !!match.inHouse;
  const name = (typeof ref === "string" ? ref : ref?.dealer) ?? "";
  return name.trim() === "" || name.toUpperCase().includes("MANO MOBILE");
}

// ─── Context ──────────────────────────────────────────────────────────────────

// ─── Customer-facing lifecycle (display layer) ──────────────────────────────────
//
// The internal JobStatus enum keeps its original values, but the SHOP-FACING
// lifecycle is relabelled per the agreed model. Mapping (internal → shown):
//   "Non-Issued" (just logged / not started) → "New" (today) or "Not Started" (older)
//   "Issued"     (repair in progress)        → "Started"
//   "Pending"    (paused, with reason)       → "Pending"
//   "Completed"  (repaired, awaiting pickup)  → "Non-Issued"
//   "Delivered"  (collected by customer)      → "Issued"
//   "Cancelled"                               → "Cancelled"

export type RepairView =
  | "New" | "Not Started" | "Started" | "Pending"
  | "Non-Issued" | "Issued" | "Cancelled" | "All";

export function isToday(isoDate: string): boolean {
  if (!isoDate) return false;
  return isoDate.slice(0, 10) === new Date().toISOString().slice(0, 10);
}

/** The shop-facing label for a job (date-aware for the not-started split). */
export function jobLabel(job: Pick<RepairJob, "status" | "createdAt">): RepairView {
  switch (job.status) {
    case "Non-Issued": return isToday(job.createdAt) ? "New" : "Not Started";
    case "Issued":     return "Started";
    case "Pending":    return "Pending";
    case "Completed":  return "Non-Issued";
    case "Delivered":  return "Issued";
    case "Cancelled":  return "Cancelled";
    default:           return "All";
  }
}

/** Does a job belong in a given tab/view? */
export function jobMatchesView(job: RepairJob, view: RepairView): boolean {
  if (view === "All") return true;
  return jobLabel(job) === view;
}

/** Colour + icon-name config for each shop-facing view. */
export const VIEW_META: Record<Exclude<RepairView, "All">, { color: string; bg: string; border: string }> = {
  "New":         { color: "#60a5fa", bg: "rgba(96,165,250,0.08)",  border: "rgba(96,165,250,0.2)"  },
  "Not Started": { color: "#fbbf24", bg: "rgba(251,191,36,0.08)",  border: "rgba(251,191,36,0.2)"  },
  "Started":     { color: "#34d399", bg: "rgba(52,211,153,0.08)",  border: "rgba(52,211,153,0.2)"  },
  "Pending":     { color: "#f59e0b", bg: "rgba(245,158,11,0.08)",  border: "rgba(245,158,11,0.2)"  },
  "Non-Issued":  { color: "#a78bfa", bg: "rgba(167,139,250,0.08)", border: "rgba(167,139,250,0.2)" },
  "Issued":      { color: "#4ade80", bg: "rgba(74,222,128,0.08)",  border: "rgba(74,222,128,0.2)"  },
  "Cancelled":   { color: "#f87171", bg: "rgba(248,113,113,0.08)", border: "rgba(248,113,113,0.2)" },
};

export { UNASSIGNED_TECHNICIAN };

/**
 * A job nobody has taken on yet. These are offered to every technician until
 * one of them starts it — see claimJob.
 */
export function isUnassigned(job: RepairJob): boolean {
  const t = (job.technician ?? "").trim();
  return t === "" || t.toLowerCase() === UNASSIGNED_TECHNICIAN.toLowerCase();
}

/** A job any technician is allowed to pick up right now. */
export function isClaimable(job: RepairJob): boolean {
  return isUnassigned(job) && job.status === "Non-Issued";
}

/**
 * "busy"        - already at their limit of jobs in progress.
 * "not-allowed" - this technician may not take unassigned jobs at all.
 */
export type ClaimResult = "claimed" | "taken" | "busy" | "not-allowed" | "error";

interface RepairContextValue {
  jobs: RepairJob[];
  /** Resolves with the saved job — the job number is assigned by the database. */
  /** `id` is optional: supply one to record a dealer's own job number, omit it
   *  and the database assigns the next RM-nnn. */
  addJob: (partial: Omit<RepairJob, "id"> & { id?: string }) => Promise<RepairJob>;
  /**
   * Apply changes optimistically and persist them. Resolves with the outcome so
   * a caller can report a rejection — a silent revert looks identical to "the
   * button does nothing".
   */
  updateJob: (id: string, changes: Partial<RepairJob>) => Promise<{ ok: boolean; error?: string }>;
  /** Take an unassigned job. "taken" means another technician got it first. */
  claimJob: (id: string, technician: string) => Promise<ClaimResult>;
  dealers: RepairDealer[];
  setDealers: Dispatch<SetStateAction<RepairDealer[]>>;
  /**
   * Save one dealer and say whether it worked.
   *
   * setDealers cannot: it has useState's shape, so it returns nothing and the
   * write it starts finishes long after the caller has moved on. Admin Control
   * was announcing "Dealer added" the moment the modal closed, and a write
   * refused by the database — which is what happened to every cashier, because
   * the registry was Admin-only — reverted the row a second later with nothing
   * said. Saved, then gone, and no reason given anywhere.
   */
  saveDealer: (dealer: RepairDealer) => Promise<{ ok: boolean; error?: string }>;
  removeDealer: (id: number) => Promise<{ ok: boolean; error?: string }>;
  /**
   * What each job has cost in outside workshop fees, by job id.
   *
   * Summed over every returned transfer, so a device that went out twice reads
   * as both. Lives here rather than on the job because a job can be sent out
   * more than once, and a column on the job would only ever hold whichever
   * figure was written last.
   *
   * Absent means no outside work — not zero. A repair that cost nothing
   * outside and a repair nobody has priced yet are different things, and only
   * one of them should show a figure.
   */
  agentCosts: Record<string, number>;
  /** True while the first load is in flight. */
  loading: boolean;
  /** Last backend error, for surfacing in the UI. */
  error: string | null;
  /** Re-read jobs and dealers from the backend. */
  refresh: () => Promise<void>;
  /** "supabase" once configured; "local" means seeded demo data, nothing is saved. */
  backend: "supabase" | "local";
}

const RepairContext = createContext<RepairContextValue>({
  jobs: [],
  addJob: async () => ({} as RepairJob),
  updateJob: async () => ({ ok: true }),
  claimJob: async () => "error",
  dealers: [],
  setDealers: () => {},
  saveDealer: async () => ({ ok: true }),
  removeDealer: async () => ({ ok: true }),
  agentCosts: {},
  loading: false,
  error: null,
  refresh: async () => {},
  backend: "local",
});

/** Local-only fallback numbering, used when Supabase isn't configured. */
function nextJobId(jobs: RepairJob[]): string {
  const nums = jobs
    .map(j => parseInt(j.id.replace(/\D/g, ""), 10))
    .filter(n => !isNaN(n));
  const max = nums.length ? Math.max(...nums) : 0;
  return `RM-${String(max + 1).padStart(3, "0")}`;
}

/**
 * Repair jobs and dealers, backed by Supabase.
 *
 * The public shape is deliberately the same as the old localStorage version so
 * the repair UI did not have to change — except `addJob`, which is now async
 * because the database assigns the job number (two cashiers can no longer be
 * handed the same RM-0xx).
 *
 * With Supabase unconfigured the provider serves the seed data in memory and
 * reports `backend: "local"`, so the app still demos rather than showing empty
 * tables. Nothing is persisted in that mode.
 */
export function RepairProvider({ children }: { children: ReactNode }) {
  const configured = isSupabaseConfigured();

  const [jobs, setJobs] = useState<RepairJob[]>([]);
  const [dealers, setDealersState] = useState<RepairDealer[]>([]);
  const [loading, setLoading] = useState(configured);
  const [error, setError] = useState<string | null>(null);

  // setDealers keeps its Dispatch signature (Admin Control calls it with an
  // updater), so the persist step needs the current list without adding a
  // render dependency — hence a ref rather than reading state in the callback.
  const dealersRef = useRef(dealers);
  useEffect(() => { dealersRef.current = dealers; }, [dealers]);

  // An outside dealer's job isn't texted through the customer lifecycle —
  // the dealer booked the device in and deals with the end customer
  // themselves, so a stream of automated "your repair is..." texts to
  // whatever phone number is on that job isn't ours to send. Only Mano
  // Mobile's own customers get it. dealersRef (not `dealers`) so this stays
  // callable from useCallbacks below without adding a dealers dependency.
  const notify = useCallback((event: JobSmsEvent, job: RepairJob) => {
    if (!isInHouseDealer(dealersRef.current, job)) return;
    notifyJobEvent(event, job);
  }, []);

  const [agentCosts, setAgentCosts] = useState<Record<string, number>>({});

  const load = useCallback(async () => {
    if (!configured) return;
    try {
      const [nextJobs, nextDealers] = await Promise.all([fetchJobs(), fetchDealers()]);
      setJobs(nextJobs);
      setDealersState(nextDealers);
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }

    // Separately, and never fatally. Outside-work costs are one line on a cost
    // breakdown; failing to read them must not leave the shop without its jobs.
    try {
      setAgentCosts(await fetchAgentCostsByJob());
    } catch {
      /* the line is simply absent until the next refresh */
    }
  }, [configured]);

  useEffect(() => {
    if (!configured) return;
    let active = true;
    (async () => {
      await load();
      if (active) setLoading(false);
    })();
    return () => { active = false; };
  }, [configured, load]);

  /**
   * Whatever another machine did to a job, this screen sees.
   *
   * The bench and the counter look at the same list from different rooms. A
   * job claimed on one stayed "available to claim" on the other until somebody
   * refreshed, and the second person to tap it was told it had been taken — by
   * themselves.
   *
   * Dealers ride along because the jobs list renders their names, and a dealer
   * renamed in Admin Control should not leave stale labels on every row.
   */
  useRealtimeTable(["repair_jobs", "repair_dealers"], load, { enabled: configured });

  const addJob = useCallback(async (partial: Omit<RepairJob, "id"> & { id?: string }): Promise<RepairJob> => {
    if (!configured) {
      const created: RepairJob = { ...partial, id: partial.id?.trim() || nextJobId(jobs) };
      setJobs(prev => [created, ...prev]);
      return created;
    }
    const created = await insertJob(partial);
    setJobs(prev => [created, ...prev]);

    // An instant job is written up after the repair is done, so "we have
    // received your device" is a message about something that finished twenty
    // minutes ago. Its own message goes out from the form that created it,
    // carrying the charges and the tracking link — see InstantJobForm.
    //
    // A backdated one is worse: the customer collected that phone in March.
    // Nothing is sent for those at all, from here or anywhere else.
    if (!created.creationType || created.creationType === "Normal") {
      // "We have your device, here is the job number."
      notify("created", created);
      // The same event by email, where the receipt has room to be a receipt.
      // Only fires when an address was given, and is a no-op otherwise.
      notifyJobEmail("created", created);
    }
    return created;
  }, [configured, jobs, notify]);

  /**
   * Optimistic: the row updates on screen immediately, then reconciles with what
   * the database actually stored. A failure reverts by reloading, so the UI can
   * never quietly show a change that was rejected by RLS.
   */
  const updateJob = useCallback(async (id: string, changes: Partial<RepairJob>): Promise<{ ok: boolean; error?: string }> => {
    // Notify from the transition, not from the caller: every screen that moves a
    // job goes through here, so the customer hears about it however it happened.
    // Comparing against the previous status also stops a repeated save from
    // texting twice.
    const before = jobs.find(j => j.id === id);
    if (before && changes.status && changes.status !== before.status) {
      const after: RepairJob = { ...before, ...changes };
      if (changes.status === "Issued" && before.status === "Non-Issued") notify("started", after);
      else if (changes.status === "Pending") notify("paused", after);
      else if (changes.status === "Completed") {
        // The "repaired and ready to collect" message is false for a Return —
        // nothing was repaired. Those customers get a call, not a template.
        if (after.completionType !== "Return") {
          notify("finished", after);
          notifyJobEmail("finished", after);
        }
      }
      // Delivered is the handover: the device has physically gone back. The
      // email is the record of collection; the text is the thank-you with the
      // money on it — which was never sent for an ordinary repair. The
      // customer heard "ready to collect" and then nothing, and walked out
      // with nothing on their phone saying what they had paid.
      //
      // Not for an Instant job (issueJob sends instant_settled with the parts
      // list, which says the same thing better), and not for a device handed
      // back unrepaired — "has been repaired and handed back" would be a lie.
      else if (changes.status === "Delivered") {
        notifyJobEmail("issued", after);
        const unrepaired = after.completionType === "Return" || after.completionType === "Cash Return";
        if (after.creationType !== "Instant" && !unrepaired) notify("collected", after);
      }
    }

    setJobs(prev => prev.map(j => (j.id === id ? { ...j, ...changes } : j)));
    if (!configured) return { ok: true };

    try {
      const fresh = await patchJob(id, changes);
      setJobs(prev => prev.map(j => (j.id === id ? fresh : j)));
      return { ok: true };
    } catch (e) {
      // Put the row back to what the database actually holds, and hand the
      // reason to the caller rather than reverting in silence.
      const message = e instanceof Error ? e.message : String(e);
      setError(message);
      void load();
      return { ok: false, error: message };
    }
  }, [configured, load, jobs, notify]);

  /**
   * Take an unassigned job. The database decides the winner (the update is
   * conditional on the job still being unassigned), so a race between two
   * technicians has exactly one winner rather than the later click silently
   * overwriting the earlier one.
   */
  const claimJob = useCallback(async (id: string, technician: string): Promise<ClaimResult> => {
    // This technician's own rules, falling back to the shop rule.
    const rules = await rulesForTechnician(technician);
    if (!rules.canClaimUnassigned) return "not-allowed";

    const mine = jobs.filter(j => j.technician === technician && j.status === "Issued").length;
    if (!rules.allowMultipleActiveJobs && mine >= 1) return "busy";
    if (rules.allowMultipleActiveJobs && rules.maxActiveJobs != null && mine >= rules.maxActiveJobs) return "busy";

    if (!configured) {
      // Same rule locally: only claim if it is still free.
      const current = jobs.find(j => j.id === id);
      if (!current || !isClaimable(current)) return "taken";
      setJobs(prev => prev.map(j => (
        j.id === id && isClaimable(j)
          ? { ...j, technician, status: "Issued" as JobStatus, startedAt: new Date().toISOString().slice(0, 10) }
          : j
      )));
      return "claimed";
    }

    try {
      const claimed = await claimJobRow(id, technician);
      if (!claimed) {
        // Somebody beat us to it — refresh so the row shows its real owner.
        await load();
        return "taken";
      }
      setJobs(prev => prev.map(j => (j.id === id ? claimed : j)));
      // Claiming *is* starting the repair, and it bypasses updateJob — so the
      // customer would otherwise never hear that work began.
      notify("started", claimed);
      return "claimed";
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      return "error";
    }
  }, [configured, jobs, load, notify]);

  /**
   * Accepts a value or an updater, like useState, and works out what changed so
   * Admin Control's add / edit / delete keep working untouched.
   */
  const setDealers = useCallback<Dispatch<SetStateAction<RepairDealer[]>>>((action) => {
    const previous = dealersRef.current;
    const next = typeof action === "function"
      ? (action as (p: RepairDealer[]) => RepairDealer[])(previous)
      : action;

    dealersRef.current = next;
    setDealersState(next);
    if (!configured) return;

    const removed = previous.filter(p => !next.some(n => n.id === p.id));
    const changed = next.filter(n => {
      const before = previous.find(p => p.id === n.id);
      return !before || JSON.stringify(before) !== JSON.stringify(n);
    });

    (async () => {
      try {
        for (const dealer of changed) await upsertDealer(dealer);
        for (const dealer of removed) await deleteDealer(dealer.id);
        // Re-read so server-assigned ids and defaults replace local guesses.
        setDealersState(await fetchDealers());
      } catch (e) {
        setError(e instanceof Error ? e.message : String(e));
        setDealersState(previous);
        dealersRef.current = previous;
      }
    })();
  }, [configured]);

  /**
   * The awaited half of setDealers.
   *
   * Writes first and only then updates what is on screen, so a refusal never
   * shows as a row that existed for a moment. The list is re-read afterwards
   * rather than patched locally, because the database assigns the id and the
   * defaults.
   */
  const saveDealer = useCallback(async (dealer: RepairDealer) => {
    if (!configured) {
      setDealersState(prev => prev.some(d => d.id === dealer.id)
        ? prev.map(d => (d.id === dealer.id ? dealer : d))
        : [...prev, dealer]);
      return { ok: true };
    }
    try {
      await upsertDealer(dealer);
      const fresh = await fetchDealers();
      dealersRef.current = fresh;
      setDealersState(fresh);
      return { ok: true };
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      setError(message);
      return { ok: false, error: message };
    }
  }, [configured]);

  const removeDealer = useCallback(async (id: number) => {
    if (!configured) {
      setDealersState(prev => prev.filter(d => d.id !== id));
      return { ok: true };
    }
    try {
      await deleteDealer(id);
      const fresh = await fetchDealers();
      dealersRef.current = fresh;
      setDealersState(fresh);
      return { ok: true };
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      setError(message);
      return { ok: false, error: message };
    }
  }, [configured]);

  const value = useMemo<RepairContextValue>(() => ({
    jobs, addJob, updateJob, claimJob, dealers, setDealers, saveDealer, removeDealer, agentCosts,
    loading, error, refresh: load,
    backend: configured ? "supabase" : "local",
  }), [jobs, addJob, updateJob, claimJob, dealers, setDealers, saveDealer, removeDealer, agentCosts, loading, error, load, configured]);

  return <RepairContext.Provider value={value}>{children}</RepairContext.Provider>;
}

export function useRepair() {
  return useContext(RepairContext);
}
