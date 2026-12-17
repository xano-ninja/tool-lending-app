import type { BadgeVariant } from "$lib/components/ui/badge";
import { HOLD_MS } from "../../../xano/waitlist_hold.js";

export function today(): string {
  return isoDate(new Date());
}

export function isoDate(d: Date): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

export function addDays(date: string, days: number): string {
  const d = new Date(`${date}T00:00:00`);
  d.setDate(d.getDate() + days);
  return isoDate(d);
}

// Dates come back as YYYY-MM-DD; parsing them bare would read them as UTC midnight.
export function formatDate(date: string): string {
  return new Date(`${date}T00:00:00`).toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
    year: "numeric",
  });
}

export function formatTimestamp(ms: number): string {
  return new Date(ms).toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
    year: "numeric",
  });
}

export function holdUntil(notifiedAt: number | null | undefined): string | null {
  return notifiedAt ? formatTimestamp(notifiedAt + HOLD_MS) : null;
}

type LoanLike = { status: string; due_date: string; overdue?: boolean };

export function isOverdue(loan: LoanLike): boolean {
  return loan.status === "out" && (loan.overdue === true || loan.due_date < today());
}

export function daysLate(loan: LoanLike): number {
  if (!isOverdue(loan)) return 0;
  const ms = new Date(`${today()}T00:00:00`).getTime() - new Date(`${loan.due_date}T00:00:00`).getTime();
  return Math.max(0, Math.round(ms / 86_400_000));
}

export function loanLabel(loan: LoanLike): string {
  if (isOverdue(loan)) return "overdue";
  if (loan.status === "returned" && loan.overdue) return "returned late";
  return loan.status === "out" ? "checked out" : loan.status;
}

export function loanVariant(loan: LoanLike): BadgeVariant {
  if (isOverdue(loan) || (loan.status === "returned" && loan.overdue)) return "destructive";
  if (loan.status === "out" || loan.status === "approved") return "default";
  if (loan.status === "requested") return "secondary";
  return "outline";
}

export function errorMessage(e: unknown, fallback: string): string {
  if (!(e instanceof Error)) return fallback;
  try {
    const body = JSON.parse(e.message);
    if (typeof body?.message === "string" && body.message) return body.message;
  } catch {
    // not a JSON error body
  }
  return e.message || fallback;
}

export function inLine(ahead: number) {
  return ahead === 0 ? "next in line" : `number ${ahead + 1} in line`;
}

type SuspensionLike = { reason: string; ends_at: number | null };

export function suspendedUntil(suspension: SuspensionLike): string {
  return suspension.ends_at ? `until ${formatTimestamp(suspension.ends_at)}` : "until an admin lifts it";
}

export function overdueEmail(loan: { overdue_notified_at?: number | null }): string {
  return loan.overdue_notified_at ? `overdue email sent ${formatTimestamp(loan.overdue_notified_at)}` : "no overdue email yet";
}
