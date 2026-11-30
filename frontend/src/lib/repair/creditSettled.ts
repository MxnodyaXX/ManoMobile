/**
 * What a delivered job's customer has paid since, through their credit account.
 *
 * A job billed on credit keeps the paid figure it had at handover. When the
 * dealer or customer later settles their account, the ledger marks the INVOICE
 * paid (sales.paid follows the credit ledger, migration 20261008000071), but
 * nothing went back to the jobs on it, so every one still showed its old
 * balance. This works out each job's share of what has been paid on its invoice,
 * without changing any stored figure.
 *
 * An invoice can carry several jobs and only one "still owed" figure, so that is
 * spread over its jobs, the most owed first (the same order the till spreads a
 * payment in). The jobs' balances therefore always add up to the invoice's.
 */

interface JobMoney {
  id: string;
  status: string;
  estimatedCost: number;
  advancePaid: number;
  writtenOff?: number;
  invoiceNo?: string | null;
}

interface InvoiceMoney {
  invoiceNo: string;
  status: string;
  total: number;
  paid?: number;
  badDebt?: number;
  jobIds?: string[];
}

const owedAtHandover = (j: JobMoney) => Math.max(0, j.estimatedCost - j.advancePaid - (j.writtenOff ?? 0));

/** Each job's paid-since-handover, keyed by job id. Only jobs with some are listed. */
export function creditSettlements(jobs: JobMoney[], sales: InvoiceMoney[]): Map<string, number> {
  const byId = new Map(jobs.map(j => [j.id, j]));
  const out = new Map<string, number>();
  for (const sale of sales) {
    // An invoice from before paid was recorded can't say; leave its jobs alone.
    if (sale.status === "Voided" || sale.paid == null || !sale.jobIds?.length) continue;
    const onIt = sale.jobIds
      .map(id => byId.get(id))
      .filter((j): j is JobMoney => !!j && j.status === "Delivered" && j.invoiceNo === sale.invoiceNo && owedAtHandover(j) > 0)
      .sort((a, b) => owedAtHandover(b) - owedAtHandover(a));
    if (onIt.length === 0) continue;
    let stillOwed = Math.max(0, sale.total - sale.paid - (sale.badDebt ?? 0));
    for (const j of onIt) {
      const owed = owedAtHandover(j);
      const left = Math.min(owed, stillOwed);
      stillOwed -= left;
      const paidSince = Math.round((owed - left) * 100) / 100;
      if (paidSince > 0) out.set(j.id, paidSince);
    }
  }
  return out;
}
