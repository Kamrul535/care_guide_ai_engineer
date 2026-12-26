"use client";

import { useQuery } from "@tanstack/react-query";
import Link from "next/link";
import { useState } from "react";
import { AppShell } from "@/components/AppShell";
import { StatusLabel } from "@/components/StatusLabel";
import { apiClient } from "@/services/api";

export default function SearchPage() {
  const [tab, setTab] = useState<"keyword" | "semantic" | "audit">("keyword");

  // Keyword filters
  const [q, setQ] = useState("");
  const [invoiceNumber, setInvoiceNumber] = useState("");
  const [supplier, setSupplier] = useState("");
  const [currency, setCurrency] = useState("");
  const [status, setStatus] = useState("");
  const [validationStatus, setValidationStatus] = useState("");
  const [amountMin, setAmountMin] = useState("");
  const [amountMax, setAmountMax] = useState("");
  const [keywordResults, setKeywordResults] = useState<Array<Record<string, unknown>>>([]);

  // Semantic search
  const [semQuery, setSemQuery] = useState("");
  const [semSupplier, setSemSupplier] = useState("");
  const [semCurrency, setSemCurrency] = useState("");
  const [semResults, setSemResults] = useState<Array<Record<string, unknown>>>([]);

  const { data: auditData } = useQuery({
    queryKey: ["audit-logs"],
    queryFn: async () => (await apiClient.get("/audit-logs/")).data,
    enabled: tab === "audit",
  });

  const runKeyword = async () => {
    const params = new URLSearchParams();
    if (q) params.set("q", q);
    if (invoiceNumber) params.set("invoice_number", invoiceNumber);
    if (supplier) params.set("supplier", supplier);
    if (currency) params.set("currency", currency);
    if (status) params.set("status", status);
    if (validationStatus) params.set("validation_status", validationStatus);
    if (amountMin) params.set("amount_min", amountMin);
    if (amountMax) params.set("amount_max", amountMax);
    const res = await apiClient.get(`/search/keyword/?${params.toString()}`);
    setKeywordResults(res.data.results || []);
  };

  const runSemantic = async () => {
    const res = await apiClient.post("/search/semantic/", {
      query: semQuery,
      supplier: semSupplier || undefined,
      currency: semCurrency || undefined,
    });
    setSemResults(res.data.results || []);
  };

  return (
    <AppShell>
      <div className="space-y-6">
        <div className="flex items-center justify-between gap-4">
          <div>
            <h1 className="font-display text-2xl font-bold text-slate-900">Hybrid Search &amp; Audit Logs</h1>
            <p className="text-xs text-slate-500 mt-0.5">
              PostgreSQL full-text multi-filter search, pgvector semantic vector retrieval, and immutable audit trail.
            </p>
          </div>
          <div className="flex items-center gap-1 p-1 bg-slate-200/70 rounded-md">
            <button
              type="button"
              onClick={() => setTab("keyword")}
              className={`px-3 py-1.5 text-xs font-medium rounded whitespace-nowrap ${
                tab === "keyword" ? "bg-white text-slate-900 shadow-sm" : "text-slate-600"
              }`}
            >
              Keyword Filters
            </button>
            <button
              type="button"
              onClick={() => setTab("semantic")}
              className={`px-3 py-1.5 text-xs font-medium rounded whitespace-nowrap ${
                tab === "semantic" ? "bg-white text-slate-900 shadow-sm" : "text-slate-600"
              }`}
            >
              Semantic Vector Search
            </button>
            <button
              type="button"
              onClick={() => setTab("audit")}
              className={`px-3 py-1.5 text-xs font-medium rounded whitespace-nowrap ${
                tab === "audit" ? "bg-white text-slate-900 shadow-sm" : "text-slate-600"
              }`}
            >
              Audit Logs
            </button>
          </div>
        </div>

        {tab === "keyword" && (
          <div className="space-y-4">
            <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-3">
              <div className="grid grid-cols-2 md:grid-cols-4 gap-3 text-xs">
                <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Free text query..." className="px-3 py-2 border border-slate-300 rounded" />
                <input value={invoiceNumber} onChange={(e) => setInvoiceNumber(e.target.value)} placeholder="Invoice Number" className="px-3 py-2 font-mono border border-slate-300 rounded" />
                <input value={supplier} onChange={(e) => setSupplier(e.target.value)} placeholder="Supplier Name" className="px-3 py-2 border border-slate-300 rounded" />
                <input value={currency} onChange={(e) => setCurrency(e.target.value)} placeholder="Currency (USD/EUR)" className="px-3 py-2 font-mono border border-slate-300 rounded" />
                <select value={status} onChange={(e) => setStatus(e.target.value)} className="px-3 py-2 border border-slate-300 rounded bg-white">
                  <option value="">Any Doc Status</option>
                  <option value="COMPLETED">COMPLETED</option>
                  <option value="NEEDS_REVIEW">NEEDS_REVIEW</option>
                  <option value="CORRUPTED_FILE">CORRUPTED_FILE</option>
                </select>
                <select value={validationStatus} onChange={(e) => setValidationStatus(e.target.value)} className="px-3 py-2 border border-slate-300 rounded bg-white">
                  <option value="">Any Validation State</option>
                  <option value="valid">Valid</option>
                  <option value="flagged">Flagged for Review</option>
                </select>
                <input value={amountMin} onChange={(e) => setAmountMin(e.target.value)} placeholder="Min Amount" className="px-3 py-2 font-mono border border-slate-300 rounded" />
                <input value={amountMax} onChange={(e) => setAmountMax(e.target.value)} placeholder="Max Amount" className="px-3 py-2 font-mono border border-slate-300 rounded" />
              </div>
              <button type="button" onClick={runKeyword} className="px-4 py-2 text-xs font-medium text-white bg-blue-700 rounded hover:bg-blue-800">
                Run Keyword Search
              </button>
            </div>

            <div className="bg-white border border-slate-200 rounded-lg divide-y divide-slate-100">
              {keywordResults.length === 0 ? (
                <p className="p-6 text-xs text-slate-500">Enter filters and run search to inspect matching records.</p>
              ) : (
                keywordResults.map((r) => (
                  <div key={String(r.id)} className="px-4 py-3 flex items-center justify-between text-xs">
                    <div>
                      <Link href={`/documents/${r.id}`} className="font-medium text-blue-700 hover:underline">
                        {String(r.filename)}
                      </Link>
                      <span className="ml-3 font-mono text-slate-500">
                        {String(r.invoice_number || "null")} · {String(r.supplier_name || "null")} · {String(r.total || "null")}
                      </span>
                    </div>
                    <StatusLabel status={String(r.status)} />
                  </div>
                ))
              )}
            </div>
          </div>
        )}

        {tab === "semantic" && (
          <div className="space-y-4">
            <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-3">
              <div className="grid grid-cols-1 md:grid-cols-4 gap-3 text-xs">
                <input
                  value={semQuery}
                  onChange={(e) => setSemQuery(e.target.value)}
                  placeholder="Describe meaning (e.g. hardware workstation invoice with math error)..."
                  className="md:col-span-2 px-3 py-2 border border-slate-300 rounded"
                />
                <input value={semSupplier} onChange={(e) => setSemSupplier(e.target.value)} placeholder="Filter Supplier" className="px-3 py-2 border border-slate-300 rounded" />
                <input value={semCurrency} onChange={(e) => setSemCurrency(e.target.value)} placeholder="Filter Currency" className="px-3 py-2 font-mono border border-slate-300 rounded" />
              </div>
              <button
                type="button"
                disabled={!semQuery.trim()}
                onClick={runSemantic}
                className="px-4 py-2 text-xs font-medium text-white bg-blue-700 rounded hover:bg-blue-800 disabled:opacity-50"
              >
                Run pgvector Semantic Search
              </button>
            </div>

            <div className="bg-white border border-slate-200 rounded-lg divide-y divide-slate-100">
              {semResults.length === 0 ? (
                <p className="p-6 text-xs text-slate-500">Semantic cosine matches will appear here.</p>
              ) : (
                semResults.map((r, i) => (
                  <div key={i} className="p-4 space-y-1 text-xs">
                    <div className="flex items-center justify-between">
                      <Link href={`/documents/${r.id}`} className="font-medium text-blue-700 hover:underline">
                        {String(r.filename)}
                      </Link>
                      <span className="font-mono text-slate-500">Similarity {String(r.score ?? "")}</span>
                    </div>
                    <p className="text-slate-600">{String(r.snippet || "")}</p>
                  </div>
                ))
              )}
            </div>
          </div>
        )}

        {tab === "audit" && (
          <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
            <table className="min-w-full text-xs">
              <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                <tr>
                  <th className="px-4 py-2.5 text-left font-medium">Timestamp</th>
                  <th className="px-4 py-2.5 text-left font-medium">Actor</th>
                  <th className="px-4 py-2.5 text-left font-medium">Action</th>
                  <th className="px-4 py-2.5 text-left font-medium">Target</th>
                  <th className="px-4 py-2.5 text-left font-medium">Details</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {(auditData?.results ?? []).map((log: Record<string, unknown>) => (
                  <tr key={String(log.id)}>
                    <td className="px-4 py-2.5 font-mono text-slate-500 whitespace-nowrap">
                      {new Date(String(log.created_at)).toLocaleString()}
                    </td>
                    <td className="px-4 py-2.5">{String(log.user_email)}</td>
                    <td className="px-4 py-2.5 font-mono text-slate-900">{String(log.action)}</td>
                    <td className="px-4 py-2.5 font-mono text-slate-600">
                      {String(log.target_type)}:{String(log.target_id).slice(0, 8)}
                    </td>
                    <td className="px-4 py-2.5 font-mono text-[11px] text-slate-600 max-w-md truncate">
                      {JSON.stringify(log.details)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </AppShell>
  );
}
