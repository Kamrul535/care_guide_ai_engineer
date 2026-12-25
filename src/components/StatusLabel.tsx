import { AlertTriangle, CheckCircle2, Clock, XCircle } from 'lucide-react';

export function StatusLabel({ status }: { status: string }) {
  const upper = status.toUpperCase();
  if (upper === 'COMPLETED' || upper === 'VERIFIED_MATCH' || upper === 'APPROVED' || upper === 'MATCH') {
    return (
      <span className="inline-flex items-center gap-1.5 text-xs font-medium text-emerald-700 whitespace-nowrap">
        <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
        <span>{status.replace(/_/g, ' ')}</span>
      </span>
    );
  }
  if (upper === 'NEEDS_REVIEW' || upper === 'PARTIAL_MATCH' || upper === 'WARNING') {
    return (
      <span className="inline-flex items-center gap-1.5 text-xs font-medium text-amber-700 whitespace-nowrap">
        <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
        <span>{status.replace(/_/g, ' ')}</span>
      </span>
    );
  }
  if (upper === 'FAILED' || upper === 'MISMATCH' || upper === 'CONFLICT' || upper === 'ERROR' || upper === 'NOT_FOUND_IN_LEDGER') {
    return (
      <span className="inline-flex items-center gap-1.5 text-xs font-medium text-red-700 whitespace-nowrap">
        <XCircle className="h-3.5 w-3.5 shrink-0" />
        <span>{status.replace(/_/g, ' ')}</span>
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1.5 text-xs font-medium text-blue-700 whitespace-nowrap">
      <Clock className="h-3.5 w-3.5 shrink-0" />
      <span>{status.replace(/_/g, ' ')}</span>
    </span>
  );
}
