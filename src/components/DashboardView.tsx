import { RefreshCw, Upload } from 'lucide-react';
import type { DashboardStatsResponse } from '../types/api';

interface DashboardViewProps {
  stats: DashboardStatsResponse | null;
  loading: boolean;
  onRefresh: () => void;
  onNavigate: (tab: string) => void;
}

export function DashboardView({ stats, loading, onRefresh, onNavigate }: DashboardViewProps) {
  const s = stats?.summary ?? {
    total_documents: 0,
    completed_documents: 0,
    failed_documents: 0,
    needs_review_documents: 0,
    active_jobs: 0,
    avg_processing_ms: null,
  };

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-bold text-slate-900">Operations Overview</h2>
          <p className="text-sm text-slate-600 mt-0.5">
            Real-time pipeline metrics, validation exceptions, and recent audit activity across your organization.
          </p>
        </div>
        <div className="flex items-center gap-3 shrink-0">
          <button
            type="button"
            onClick={onRefresh}
            disabled={loading}
            className="px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded-md hover:bg-slate-50 transition-colors inline-flex items-center gap-1.5 whitespace-nowrap"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span>Refresh</span>
          </button>
          <button
            type="button"
            onClick={() => onNavigate('upload')}
            className="px-4 py-2 text-xs font-medium text-white bg-blue-600 rounded-md hover:bg-blue-700 transition-colors inline-flex items-center gap-1.5 whitespace-nowrap"
          >
            <Upload className="h-3.5 w-3.5" />
            <span>Upload Documents</span>
          </button>
        </div>
      </div>

      {/* Primary KPI Grid (Flat hairline-bordered metrics, tabular numerals) */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4">
        <div className="bg-white border border-slate-200 rounded-lg p-4">
          <p className="text-xs font-medium text-slate-500">Total Documents</p>
          <p className="text-2xl font-bold font-mono tabular-nums text-slate-900 mt-1">{s.total_documents}</p>
        </div>
        <div className="bg-white border border-slate-200 rounded-lg p-4">
          <p className="text-xs font-medium text-emerald-700">Verified Completed</p>
          <p className="text-2xl font-bold font-mono tabular-nums text-slate-900 mt-1">{s.completed_documents}</p>
        </div>
        <div className="bg-white border border-slate-200 rounded-lg p-4">
          <p className="text-xs font-medium text-amber-700">Requires Manual Review</p>
          <p className="text-2xl font-bold font-mono tabular-nums text-slate-900 mt-1">{s.needs_review_documents}</p>
        </div>
        <div className="bg-white border border-slate-200 rounded-lg p-4">
          <p className="text-xs font-medium text-red-700">Failed Jobs</p>
          <p className="text-2xl font-bold font-mono tabular-nums text-slate-900 mt-1">{s.failed_documents}</p>
        </div>
        <div className="bg-white border border-slate-200 rounded-lg p-4">
          <p className="text-xs font-medium text-slate-500">Avg Processing Time</p>
          <p className="text-2xl font-bold font-mono tabular-nums text-slate-900 mt-1">
            {s.avg_processing_ms !== null ? `${s.avg_processing_ms} ms` : '—'}
          </p>
        </div>
      </div>

      {/* Empty state guidance if no documents uploaded yet */}
      {s.total_documents === 0 && (
        <div className="bg-white border border-slate-200 rounded-lg p-8 text-center">
          <h3 className="text-base font-semibold text-slate-900">No documents processed yet</h3>
          <p className="text-sm text-slate-600 mt-1 max-w-xl mx-auto">
            Upload PDF invoices, scanned receipts (JPG, PNG, TIFF), or multi-sheet Excel and CSV ledgers to run automated OCR, structured AI extraction, and deterministic validation.
          </p>
          <div className="mt-5 flex items-center justify-center gap-3">
            <button
              type="button"
              onClick={() => onNavigate('upload')}
              className="px-4 py-2 text-xs font-medium text-white bg-blue-600 rounded-md hover:bg-blue-700"
            >
              Upload First Batch
            </button>
            <button
              type="button"
              onClick={() => onNavigate('settings')}
              className="px-4 py-2 text-xs font-medium text-slate-700 bg-slate-100 rounded-md hover:bg-slate-200"
            >
              Run Benchmark Dataset
            </button>
          </div>
        </div>
      )}

      {/* Two-column Validation Breakdown & Recent Audit Activity */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="bg-white border border-slate-200 rounded-lg">
          <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
            <h3 className="text-sm font-semibold text-slate-900">Open Validation Issues by Rule</h3>
            <button
              type="button"
              onClick={() => onNavigate('reviews')}
              className="text-xs font-medium text-blue-600 hover:underline whitespace-nowrap"
            >
              Open Review Queue
            </button>
          </div>
          <div className="divide-y divide-slate-100">
            {stats?.validation_breakdown && stats.validation_breakdown.length > 0 ? (
              stats.validation_breakdown.map((item) => (
                <div key={item.rule_code} className="px-5 py-3 flex items-center justify-between text-sm">
                  <span className="font-mono text-xs text-slate-700">{item.rule_code}</span>
                  <span className="font-mono tabular-nums font-medium text-slate-900">{item.count}</span>
                </div>
              ))
            ) : (
              <p className="px-5 py-8 text-xs text-slate-500 text-center">No unresolved validation issues recorded.</p>
            )}
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-lg">
          <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
            <h3 className="text-sm font-semibold text-slate-900">Recent Processing & Audit Log</h3>
            <button
              type="button"
              onClick={() => onNavigate('processing')}
              className="text-xs font-medium text-blue-600 hover:underline whitespace-nowrap"
            >
              View Job Queue
            </button>
          </div>
          <div className="divide-y divide-slate-100 max-h-80 overflow-y-auto">
            {stats?.recent_activity && stats.recent_activity.length > 0 ? (
              stats.recent_activity.map((act) => (
                <div key={act.id} className="px-5 py-3 flex items-start justify-between gap-4">
                  <div className="min-w-0">
                    <p className="text-xs font-medium text-slate-900 truncate">{act.action.replace(/_/g, ' ')}</p>
                    <p className="text-xs text-slate-500 mt-0.5 truncate">
                      {act.actor_email || 'System Worker'} · {act.target_type} {act.target_id.slice(0, 8)}
                    </p>
                  </div>
                  <span className="text-xs font-mono tabular-nums text-slate-500 shrink-0">
                    {new Date(act.created_at).toLocaleTimeString()}
                  </span>
                </div>
              ))
            ) : (
              <p className="px-5 py-8 text-xs text-slate-500 text-center">Audit events will appear as documents are uploaded and reviewed.</p>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
