/**
 * Customer phone numbers as a contacts file for an SMS service, in the shape of
 * Text.lk's import template: a "Phone" column with numbers written 947XXXXXXXX
 * (country code, no + or leading 0) and a "FirstName" column.
 *
 * Only Sri Lankan mobile numbers go in, since a landline can't take a text.
 * Each number appears once.
 */

/** 07X XXX XXXX, +94 7X…, 0094 7X…, 7XXXXXXXX → 947XXXXXXXX; null if not a mobile. */
export function toSmsNumber(raw: string): string | null {
  // A field can hold two numbers ("0771234567 / 0712345678"): the first mobile wins.
  for (const part of raw.split(/[,/;|&]|\bor\b/i)) {
    let d = part.replace(/\D/g, "");
    if (d.startsWith("0094")) d = d.slice(2);
    if (d.length === 10 && d.startsWith("0")) d = `94${d.slice(1)}`;
    else if (d.length === 9 && d.startsWith("7")) d = `94${d}`;
    if (/^947\d{8}$/.test(d)) return d;
  }
  return null;
}

/** The first word of a name, for "Hi {FirstName}". */
export function firstNameOf(name: string): string {
  const first = name.trim().split(/[\s,]+/)[0] ?? "";
  return /^walk-?in$/i.test(first) ? "" : first;
}

export interface PhoneExport {
  csv: string;
  exported: number;
  /** No number, or not a Sri Lankan mobile. */
  noMobile: number;
  /** Same number as someone already in the file. */
  duplicates: number;
}

/** A spreadsheet would run a cell starting like a formula; quote and defuse it. */
function cell(value: string): string {
  const safe = /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
  return /[",\r\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

export function buildPhoneExport(people: { name: string; phone: string }[]): PhoneExport {
  const seen = new Set<string>();
  const lines = ["Phone,FirstName"];
  let noMobile = 0;
  let duplicates = 0;
  for (const p of people) {
    const phone = toSmsNumber(p.phone ?? "");
    if (!phone) { noMobile++; continue; }
    if (seen.has(phone)) { duplicates++; continue; }
    seen.add(phone);
    lines.push(`${phone},${cell(firstNameOf(p.name ?? ""))}`);
  }
  return { csv: `${lines.join("\r\n")}\r\n`, exported: seen.size, noMobile, duplicates };
}

/** Saves the file through the browser's download. */
export function downloadCsv(csv: string, fileName: string): void {
  const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
