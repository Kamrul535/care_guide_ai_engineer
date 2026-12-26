"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import Link from "next/link";
import { useState } from "react";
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
        <div className="flex items-center justify-between gap-4">
          <div>
            <h1 className="font-display text-2xl font-bold text-slate-900">Processing Jobs &amp; Dead-Letter Queue</h1>
            <p className="text-xs text-slate-500 mt-0.5">
              Track Celery pipeline stages, inspect corrupted files, and retry or discard dead-letter jobs.
            </p>
          </div>
          <div className="flex items-center gap-1 p-1 bg-slate-200/70 rounded-md">
            <button
              type="button"
              onClick={() => setFilterMode("all")}
              className={`px-3 py-1.5 text-xs font-medium rounded whitespace-nowrap ${
                filterMode === "all" ? "bg-white text-slate-900 shadow-sm" : "text-slate-600 hover:text-slate-900"
              }`}
            >
              All Jobs
            </button>
            <button
              type="button"
              onClick={() => setFilterMode("dlq")}
              className={`px-3 py-1.5 text-xs font-medium rounded whitespace-nowrap ${
                filterMode === "dlq" ? "bg-white text-red-700 shadow-sm" : "text-slate-600 hover:text-slate-900"
              }`}
            >
              Dead-Letter Queue
            </button>
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
          {isLoading ? (
            <div className="p-6 text-xs text-slate-500">Loading queue status...</div>
          ) : rows.length === 0 ? (
            <div className="p-8 text-center text-xs text-slate-500">
              {filterMode === "dlq" ? "No jobs currently in the Dead-Letter Queue." : "No processing jobs recorded yet."}
            </div>
          ) : (
            <table className="min-w-full text-xs">
              <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                <tr>
                  <th className="px-4 py-2.5 text-left font-medium">Document</th>
                  <th className="px-4 py-2.5 text-left font-medium">Stage / Status</th>
                  <th className="px-4 py-2.5 text-right font-medium">Attempts</th>
                  <th className="px-4 py-2.5 text-right font-medium">Progress</th>
                  <th className="px-4 py-2.5 text-left font-medium">Error / Dead-Letter Reason</th>
                  <th className="px-4 py-2.5 text-right font-medium">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {rows.map((j) => (
                  <tr key={j.id} className="hover:bg-slate-50">
                    <td className="px-4 py-2.5 font-medium text-blue-700">
                      <Link href={`/documents/${j.document_id}`} className="hover:underline">
                        {j.filename}
                      </Link>
                    </td>
                    <td className="px-4 py-2.5">
                      <StatusLabel status={j.status} />
                      {j.is_dead_letter && <span className="ml-2 text-red-700 font-mono text-[11px]">[DLQ]</span>}
                    </td>
                    <td className="px-4 py-2.5 text-right font-mono tabular-nums">
                      {j.attempts}/{j.max_retries + 1}
                    </td>
                    <td className="px-4 py-2.5 text-right font-mono tabular-nums">{j.progress_pct}%</td>
                    <td className="px-4 py-2.5 text-red-700 max-w-sm truncate" title={j.dead_letter_reason || j.error_message}>
                      {j.dead_letter_reason || j.error_message || "—"}
                    </td>
                    <td className="px-4 py-2.5 text-right space-x-2 whitespace-nowrap">
                      {(j.is_dead_letter || j.status === "FAILED" || j.document_status === "CORRUPTED_FILE") && (
                        <>
                          <button
                            type="button"
                            onClick={() => retryMutation.mutate(j.id)}
                            disabled={retryMutation.isPending}
                            className="px-2.5 py-1 bg-blue-700 text-white rounded hover:bg-blue-800"
                          >
                            Retry
                          </button>
                          {j.is_dead_letter && (
                            <button
                              type="button"
                              onClick={() => discardMutation.mutate(j.id)}
                              disabled={discardMutation.isPending}
                              className="px-2.5 py-1 bg-slate-100 text-slate-700 border border-slate-200 rounded hover:bg-slate-200"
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
          )}
        </div>
      </div>
    </AppShell>
  );
}
