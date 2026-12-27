"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Cpu } from "lucide-react";
import Link from "next/link";
import { useEffect, useState } from "react";
import { AppShell } from "@/components/AppShell";
import { StatusLabel } from "@/components/StatusLabel";
import { apiClient } from "@/services/api";

interface ProcessingJobRow {
  id: string;
  document_id: string;
  filename: string;
  document_status: string;
  status: string;
  stage: string;
  progress_pct: number;
  attempts: number;
  max_retries: number;
  is_dead_letter: boolean;
  dead_letter_reason: string;
  error_message: string;
}

export default function ProcessingPage() {
  const qc = useQueryClient();
  const [filterMode, setFilterMode] = useState<"all" | "dlq">("all");

  useEffect(() => {
    if (typeof window !== "undefined") {
      const params = new URLSearchParams(window.location.search);
      if (params.get("tab") === "dlq") {
        setFilterMode("dlq");
      }
    }
  }, []);

  const { data, isLoading } = useQuery({
    queryKey: ["processing-jobs", filterMode],
    queryFn: async () => {
      const qs = filterMode === "dlq" ? "?dead_letter=true" : "";
      return (await apiClient.get(`/processing/${qs}`)).data;
    },
    refetchInterval: 2500,
  });

  const retryMutation = useMutation({
    mutationFn: (jobId: string) => apiClient.post(`/processing/${jobId}/retry/`),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["processing-jobs"] }),
  });

  const discardMutation = useMutation({
    mutationFn: (jobId: string) => apiClient.post(`/processing/${jobId}/discard/`),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["processing-jobs"] }),
  });

  const rows: ProcessingJobRow[] = data?.results ?? [];

  return (
    <AppShell>
      <div className="space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="min-w-0">
            <h1 className="font-display text-2xl font-bold tracking-tight text-slate-950">
              Processing Jobs &amp; Dead-Letter Queue
            </h1>
            <p className="text-[13px] text-slate-500 mt-1">
              Track Celery pipeline stages, inspect corrupted files, and retry or discard dead-letter jobs.
            </p>
          </div>
          <div className="flex items-center gap-1 p-1 bg-slate-200/70 rounded-lg shrink-0">
            <button
              type="button"
              onClick={() => setFilterMode("all")}
              className={`px-3.5 py-1.5 text-xs font-semibold rounded-md whitespace-nowrap cursor-pointer ${
                filterMode === "all" ? "bg-white text-slate-950 shadow-xs" : "text-slate-600 hover:text-slate-900"
              }`}
            >
              All Jobs
            </button>
            <button
              type="button"
              onClick={() => setFilterMode("dlq")}
              className={`px-3.5 py-1.5 text-xs font-semibold rounded-md whitespace-nowrap cursor-pointer ${
                filterMode === "dlq" ? "bg-white text-red-700 shadow-xs" : "text-slate-600 hover:text-slate-900"
              }`}
            >
              Dead-Letter Queue
            </button>
          </div>
        </div>

        <div className="bg-white border border-slate-200/80 rounded-xl shadow-[0_1px_2px_rgba(15,23,42,0.03)] overflow-hidden">
          {isLoading ? (
            <div className="p-6 text-xs text-slate-500">Loading queue status...</div>
          ) : rows.length === 0 ? (
            <div className="p-10 text-center space-y-2.5">
              <div className="w-10 h-10 rounded-xl bg-slate-100 text-slate-500 flex items-center justify-center mx-auto">
                <Cpu className="w-5 h-5" />
              </div>
              <p className="text-xs text-slate-500">
                {filterMode === "dlq" ? "No jobs currently in the Dead-Letter Queue." : "No processing jobs recorded yet."}
              </p>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="min-w-full text-xs">
                <thead className="bg-slate-50/70 border-b border-slate-200/80 text-slate-500">
                  <tr>
                    <th className="px-5 py-3 text-left font-semibold whitespace-nowrap">Document</th>
                    <th className="px-5 py-3 text-left font-semibold whitespace-nowrap">Stage / Status</th>
                    <th className="px-5 py-3 text-right font-semibold whitespace-nowrap">Attempts</th>
                    <th className="px-5 py-3 text-right font-semibold whitespace-nowrap">Progress</th>
                    <th className="px-5 py-3 text-left font-semibold whitespace-nowrap">Error / Dead-Letter Reason</th>
                    <th className="px-5 py-3 text-right font-semibold whitespace-nowrap">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {rows.map((j) => (
                    <tr key={j.id} className="hover:bg-slate-50/80">
                      <td className="px-5 py-3.5 font-medium text-blue-700 max-w-[220px] truncate">
                        <Link href={`/documents/${j.document_id}`} className="hover:underline">
                          {j.filename}
                        </Link>
                      </td>
                      <td className="px-5 py-3.5 whitespace-nowrap">
                        <div className="inline-flex items-center gap-2">
                          <StatusLabel status={j.status} />
                          {j.is_dead_letter && (
                            <span className="text-red-700 font-mono text-[11px] font-semibold">· DLQ</span>
                          )}
                        </div>
                      </td>
                      <td className="px-5 py-3.5 text-right font-mono tabular-nums text-slate-700 whitespace-nowrap">
                        {j.attempts}/{j.max_retries + 1}
                      </td>
                      <td className="px-5 py-3.5 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-2.5 justify-end">
                          <div className="w-16 h-1.5 bg-slate-100 rounded-full overflow-hidden">
                            <div
                              className={`h-full rounded-full ${
                                j.is_dead_letter || j.status === "FAILED"
                                  ? "bg-red-600"
                                  : j.progress_pct >= 100
                                    ? "bg-emerald-600"
                                    : "bg-blue-600"
                              }`}
                              style={{ width: `${Math.max(0, Math.min(100, j.progress_pct))}%` }}
                            />
                          </div>
                          <span className="font-mono tabular-nums text-slate-700 w-9 text-right">
                            {j.progress_pct}%
                          </span>
                        </div>
                      </td>
                      <td
                        className="px-5 py-3.5 text-red-700 max-w-[300px] truncate"
                        title={j.dead_letter_reason || j.error_message}
                      >
                        {j.dead_letter_reason || j.error_message || "—"}
                      </td>
                      <td className="px-5 py-3.5 text-right space-x-2 whitespace-nowrap">
                        {(j.is_dead_letter || j.status === "FAILED" || j.document_status === "CORRUPTED_FILE") && (
                          <>
                            <button
                              type="button"
                              onClick={() => retryMutation.mutate(j.id)}
                              disabled={retryMutation.isPending}
                              className="px-3 py-1.5 text-xs font-semibold bg-blue-700 text-white rounded-md hover:bg-blue-800 whitespace-nowrap cursor-pointer"
                            >
                              Retry
                            </button>
                            {j.is_dead_letter && (
                              <button
                                type="button"
                                onClick={() => discardMutation.mutate(j.id)}
                                disabled={discardMutation.isPending}
                                className="px-3 py-1.5 text-xs font-semibold bg-white text-slate-700 border border-slate-200 rounded-md hover:bg-slate-100 whitespace-nowrap cursor-pointer"
                              >
                                Discard
                              </button>
                            )}
                          </>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>
    </AppShell>
  );
}
