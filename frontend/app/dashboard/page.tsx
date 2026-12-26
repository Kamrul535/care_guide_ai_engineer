"use client";

import { useQuery } from "@tanstack/react-query";
import Link from "next/link";
import { AppShell } from "@/components/AppShell";
import { StatusLabel } from "@/components/StatusLabel";
import { apiClient } from "@/services/api";

export default function DashboardPage() {
  const { data, isLoading } = useQuery({
    queryKey: ["dashboard-stats"],
    queryFn: async () => (await apiClient.get("/dashboard/statistics/")).data,
  });

  const { data: docsData } = useQuery({
    queryKey: ["dashboard-recent-docs"],
    queryFn: async () => (await apiClient.get("/documents/")).data,
  });

  const s = data?.summary ?? {};
  const docs = (docsData?.results ?? []).slice(0, 8);

  return (
    <AppShell>
      <div className="space-y-6">
        <div className="flex items-center justify-between gap-4">
          <div>
            <h1 className="font-display text-2xl font-bold text-slate-900">Operations Overview</h1>
            <p className="text-xs text-slate-500 mt-0.5">
              Document throughput, review queue backlog, dead-letter isolation, and processing latency.
            </p>
          </div>
          <Link
            href="/upload"
            className="px-4 py-2 text-xs font-medium text-white bg-blue-700 rounded-md hover:bg-blue-800 whitespace-nowrap"
          >
            Upload Documents
          </Link>
        </div>

        {isLoading ? (
          <div className="grid grid-cols-2 lg:grid-cols-6 gap-4">
            {Array.from({ length: 6 }).map((_, idx) => (
              <div key={idx} className="bg-white border border-slate-200 rounded-lg p-4 h-20 animate-pulse" />
            ))}
          </div>
        ) : (
          <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-4">
            <div className="bg-white border border-slate-200 rounded-lg p-4">
              <p className="text-xs text-slate-500">Total Documents</p>
              <p className="text-2xl font-bold font-mono tabular-nums mt-1">{s.total_documents ?? 0}</p>
            </div>
            <div className="bg-white border border-slate-200 rounded-lg p-4">
              <p className="text-xs text-emerald-700">Completed</p>
              <p className="text-2xl font-bold font-mono tabular-nums mt-1">{s.completed_documents ?? 0}</p>
            </div>
            <div className="bg-white border border-slate-200 rounded-lg p-4">
              <p className="text-xs text-amber-700">Needs Review</p>
              <p className="text-2xl font-bold font-mono tabular-nums mt-1">{s.needs_review_documents ?? 0}</p>
            </div>
            <div className="bg-white border border-slate-200 rounded-lg p-4">
              <p className="text-xs text-red-700">Corrupted / Failed</p>
              <p className="text-2xl font-bold font-mono tabular-nums mt-1">
                {(s.corrupted_documents ?? 0) + (s.failed_documents ?? 0)}
              </p>
            </div>
            <div className="bg-white border border-slate-200 rounded-lg p-4">
              <p className="text-xs text-red-700">Dead-Letter Queue</p>
              <p className="text-2xl font-bold font-mono tabular-nums mt-1">{s.dead_letter_jobs ?? 0}</p>
            </div>
            <div className="bg-white border border-slate-200 rounded-lg p-4">
              <p className="text-xs text-slate-500">p50 / p95 Latency</p>
              <p className="text-lg font-bold font-mono tabular-nums mt-1.5">
                {Math.round(s.p50_processing_ms ?? 0)} / {Math.round(s.p95_processing_ms ?? 0)} ms
              </p>
            </div>
          </div>
        )}

        <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between">
            <h2 className="text-sm font-semibold text-slate-900">Recent Documents</h2>
            <Link href="/documents" className="text-xs font-medium text-blue-700 hover:underline">
              View All Documents
            </Link>
          </div>
          {docs.length === 0 ? (
            <div className="p-8 text-center text-xs text-slate-500 space-y-2">
              <p>No documents uploaded in this organization yet.</p>
              <Link href="/upload" className="inline-block text-blue-700 font-medium hover:underline">
                Upload PDF, Image, or Spreadsheet Files
              </Link>
            </div>
          ) : (
            <table className="min-w-full text-xs">
              <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                <tr>
                  <th className="px-4 py-2.5 text-left font-medium">Filename</th>
                  <th className="px-4 py-2.5 text-left font-medium">Invoice #</th>
                  <th className="px-4 py-2.5 text-left font-medium">Supplier</th>
                  <th className="px-4 py-2.5 text-right font-medium">Total</th>
                  <th className="px-4 py-2.5 text-right font-medium">Issues</th>
                  <th className="px-4 py-2.5 text-left font-medium">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {docs.map((doc: Record<string, string | number | null>) => (
                  <tr key={String(doc.id)} className="hover:bg-slate-50">
                    <td className="px-4 py-2.5 font-medium text-blue-700">
                      <Link href={`/documents/${doc.id}`} className="hover:underline">
                        {doc.filename}
                      </Link>
                    </td>
                    <td className="px-4 py-2.5 font-mono tabular-nums">{doc.invoice_number || "null"}</td>
                    <td className="px-4 py-2.5">{doc.supplier_name || "null"}</td>
                    <td className="px-4 py-2.5 text-right font-mono tabular-nums">
                      {doc.total ? `${doc.currency || ""} ${doc.total}` : "null"}
                    </td>
                    <td className="px-4 py-2.5 text-right font-mono tabular-nums">{doc.issues_count ?? 0}</td>
                    <td className="px-4 py-2.5">
                      <StatusLabel status={String(doc.status)} />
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
