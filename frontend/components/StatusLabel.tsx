import { AlertTriangle, CheckCircle2, Clock, RefreshCw, XCircle } from "lucide-react";
import React from "react";

interface StatusConfig {
  text: string;
  icon: "success" | "warning" | "error" | "active" | "neutral";
}

const STATUS_CONFIG: Record<string, StatusConfig> = {
  COMPLETED: { text: "text-emerald-700", icon: "success" },
  VERIFIED_MATCH: { text: "text-emerald-700", icon: "success" },
  APPROVED: { text: "text-emerald-700", icon: "success" },
  AUTO_VERIFIED: { text: "text-emerald-700", icon: "success" },
  MATCH: { text: "text-emerald-700", icon: "success" },
  NEEDS_REVIEW: { text: "text-amber-700", icon: "warning" },
  WARNING: { text: "text-amber-700", icon: "warning" },
  warning: { text: "text-amber-700", icon: "warning" },
  NOT_FOUND_IN_LEDGER: { text: "text-amber-700", icon: "warning" },
  MISSING: { text: "text-amber-700", icon: "warning" },
  QUEUED: { text: "text-slate-600", icon: "neutral" },
  UPLOADED: { text: "text-slate-600", icon: "neutral" },
  DISCARDED: { text: "text-slate-500", icon: "neutral" },
  EXTRACTING: { text: "text-blue-700", icon: "active" },
  AI_PROCESSING: { text: "text-blue-700", icon: "active" },
  VALIDATING: { text: "text-blue-700", icon: "active" },
  INDEXING: { text: "text-blue-700", icon: "active" },
  FAILED: { text: "text-red-700", icon: "error" },
  CORRUPTED_FILE: { text: "text-red-700", icon: "error" },
  "CORRUPTED_FILE · DEAD_LETTER": { text: "text-red-700", icon: "error" },
  DEAD_LETTER: { text: "text-red-700", icon: "error" },
  CONFLICT: { text: "text-red-700", icon: "error" },
  MISMATCH: { text: "text-red-700", icon: "error" },
  ERROR: { text: "text-red-700", icon: "error" },
  error: { text: "text-red-700", icon: "error" },
};

export function StatusLabel({ status }: { status?: string | null }) {
  const val = status || "UNKNOWN";
  const cfg = STATUS_CONFIG[val] || { text: "text-slate-700", icon: "neutral" as const };

  return (
    <span className={`inline-flex items-center gap-1.5 font-mono text-xs font-semibold whitespace-nowrap ${cfg.text}`}>
      {cfg.icon === "success" && <CheckCircle2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />}
      {cfg.icon === "warning" && <AlertTriangle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />}
      {cfg.icon === "error" && <XCircle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />}
      {cfg.icon === "active" && <RefreshCw className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />}
      {cfg.icon === "neutral" && <Clock className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />}
      <span>{val}</span>
    </span>
  );
}
