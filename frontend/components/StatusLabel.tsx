import React from "react";

const STATUS_STYLES: Record<string, string> = {
  COMPLETED: "text-emerald-700",
  VERIFIED_MATCH: "text-emerald-700",
  APPROVED: "text-emerald-700",
  AUTO_VERIFIED: "text-emerald-700",
  MATCH: "text-emerald-700",
  NEEDS_REVIEW: "text-amber-700",
  WARNING: "text-amber-700",
  warning: "text-amber-700",
  QUEUED: "text-slate-600",
  UPLOADED: "text-slate-600",
  EXTRACTING: "text-blue-700",
  AI_PROCESSING: "text-blue-700",
  VALIDATING: "text-blue-700",
  INDEXING: "text-blue-700",
  FAILED: "text-red-700",
  CORRUPTED_FILE: "text-red-700",
  DEAD_LETTER: "text-red-700",
  CONFLICT: "text-red-700",
  MISMATCH: "text-red-700",
  ERROR: "text-red-700",
  error: "text-red-700",
  NOT_FOUND_IN_LEDGER: "text-amber-700",
  MISSING: "text-amber-700",
};

export function StatusLabel({ status }: { status?: string | null }) {
  const val = status || "UNKNOWN";
  const cls = STATUS_STYLES[val] || "text-slate-700";
  return <span className={`font-mono text-xs font-medium whitespace-nowrap ${cls}`}>{val}</span>;
}
