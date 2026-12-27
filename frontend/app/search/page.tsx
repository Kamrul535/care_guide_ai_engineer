"use client";

import { useQuery } from "@tanstack/react-query";
import { Search } from "lucide-react";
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
  const [searchError, setSearchError] = useState<string | null>(null);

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
    setSearchError(null);
    try {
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
    } catch {
      setSearchError("Keyword search failed. Verify filters and ensure you are signed in.");
    }
  };

  const runSemantic = async () => {
    setSearchError(null);
    try {
      const res = await apiClient.post("/search/semantic/", {
        query: semQuery,
        supplier: semSupplier || undefined,
        currency: semCurrency || undefined,
      });
      setSemResults(res.data.results || []);
    } catch {
      setSearchError("Semantic search unavailable right now. Check Gemini embedding API configuration.");
    }
  };

  return (
    <AppShell>
      <div className="space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="min-w-0">
            <h1 className="font-display text-2xl font-bold tracking-tight text-slate-950">
              Hybrid Search &amp; Audit Logs
            </h1>
            <p className="text-[13px] text-slate-500 mt-1">
              PostgreSQL full-text multi-filter search, pgvector semantic vector retrieval, and immutable audit trail.
            </p>
          </div>
          <div className="flex items-center gap-1 p-1 bg-slate-200/70 rounded-lg max-w-full overflow-x-auto shrink-0">
            <button
              type="button"
              onClick={() => {
                setTab("keyword");
                setSearchError(null);
              }}
              className={`px-3.5 py-1.5 text-xs font-semibold rounded-md whitespace-nowrap shrink-0 cursor-pointer ${
                tab === "keyword" ? "bg-white text-slate-950 shadow-xs" : "text-slate-600 hover:text-slate-900"
              }`}
            >
              Keyword Filters
            </button>
            <button
              type="button"
              onClick={() => {
                setTab("semantic");
                setSearchError(null);
              }}
              className={`px-3.5 py-1.5 text-xs font-semibold rounded-md whitespace-nowrap shrink-0 cursor-pointer ${
                tab === "semantic" ? "bg-white text-slate-950 shadow-xs" : "text-slate-600 hover:text-slate-900"
              }`}
            >
              Semantic Vector Search
            </button>
            <button
              type="button"
              onClick={() => {
                setTab("audit");
                setSearchError(null);
              }}
              className={`px-3.5 py-1.5 text-xs font-semibold rounded-md whitespace-nowrap shrink-0 cursor-pointer ${
                tab === "audit" ? "bg-white text-slate-950 shadow-xs" : "text-slate-600 hover:text-slate-900"
              }`}
            >
              Audit Logs
            </button>
          </div>
        </div>

        {searchError && (
          <p className="text-xs text-red-700 bg-red-50 border border-red-200/80 p-3.5 rounded-lg break-words">
            {searchError}
          </p>
        )}

        {tab === "keyword" && (
          <div className="space-y-4">
            <div className="bg-white border border-slate-200/80 rounded-xl shadow-[0_1px_2px_rgba(15,23,42,0.03)] p-5 sm:p-6 space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
                <input
                  value={q}
                  onChange={(e) => setQ(e.target.value)}
                  placeholder="Free text query..."
                  className="w-full min-w-0 h-9 px-3 border border-slate-200 rounded-lg bg-white hover:border-slate-300"
                />
                <input
                  value={invoiceNumber}
                  onChange={(e) => setInvoiceNumber(e.target.value)}
                  placeholder="Invoice Number"
                  className="w-full min-w-0 h-9 px-3 font-mono border border-slate-200 rounded-lg bg-white hover:border-slate-300"
                />
                <input
                  value={supplier}
                  onChange={(e) => setSupplier(e.target.value)}
                  placeholder="Supplier Name"
                  className="w-full min-w-0 h-9 px-3 border border-slate-200 rounded-lg bg-white hover:border-slate-300"
                />
                <input
                  value={currency}
                  onChange={(e) => setCurrency(e.target.value)}
                  placeholder="Currency (USD/EUR)"
                  className="w-full min-w-0 h-9 px-3 font-mono border border-slate-200 rounded-lg bg-white hover:border-slate-300"
                />
                <select
                  value={status}
                  onChange={(e) => setStatus(e.target.value)}
                  className="w-full min-w-0 h-9 px-3 border border-slate-200 rounded-lg bg-white hover:border-slate-300"
                >
                  <option value="">Any Doc Status</option>
                  <option value="COMPLETED">COMPLETED</option>
                  <option value="NEEDS_REVIEW">NEEDS_REVIEW</option>
                  <option value="CORRUPTED_FILE">CORRUPTED_FILE</option>
                </select>
                <select
                  value={validationStatus}
                  onChange={(e) => setValidationStatus(e.target.value)}
                  className="w-full min-w-0 h-9 px-3 border border-slate-200 rounded-lg bg-white hover:border-slate-300"
                >
                  <option value="">Any Validation State</option>
                  <option value="valid">Valid</option>
                  <option value="flagged">Flagged for Review</option>
                </select>
                <input
                  value={amountMin}
                  onChange={(e) => setAmountMin(e.target.value)}
                  placeholder="Min Amount"
                  className="w-full min-w-0 h-9 px-3 font-mono border border-slate-200 rounded-lg bg-white hover:border-slate-300"
                />
                <input
                  value={amountMax}
                  onChange={(e) => setAmountMax(e.target.value)}
                  placeholder="Max Amount"
                  className="w-full min-w-0 h-9 px-3 font-mono border border-slate-200 rounded-lg bg-white hover:border-slate-300"
                />
              </div>
              <button
                type="button"
                onClick={runKeyword}
                className="inline-flex items-center gap-2 px-4 py-2.5 text-xs font-semibold text-white bg-blue-700 rounded-lg hover:bg-blue-800 whitespace-nowrap cursor-pointer shadow-xs"
              >
                <Search className="w-3.5 h-3.5 shrink-0" />
                <span>Run Keyword Search</span>
              </button>
            </div>

            <div className="bg-white border border-slate-200/80 rounded-xl shadow-[0_1px_2px_rgba(15,23,42,0.03)] divide-y divide-slate-100">
              {keywordResults.length === 0 ? (
                <p className="p-8 text-center text-xs text-slate-500">
                  Enter filters and run search to inspect matching records.
                </p>
              ) : (
                keywordResults.map((r) => (
                  <div
                    key={String(r.id)}
                    className="px-5 py-3.5 flex flex-wrap items-center justify-between gap-3 text-xs min-w-0 hover:bg-slate-50/80"
                  >
                    <div className="min-w-0 flex-1 space-y-1">
                      <Link href={`/documents/${r.id}`} className="font-semibold text-blue-700 hover:underline break-all">
                        {String(r.filename)}
                      </Link>
                      <p className="font-mono text-slate-500 truncate">
                        {String(r.invoice_number || "null")} · {String(r.supplier_name || "null")} ·{" "}
                        {String(r.total || "null")}
                      </p>
                    </div>
                    <div className="shrink-0">
                      <StatusLabel status={String(r.status)} />
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>
        )}

        {tab === "semantic" && (
          <div className="space-y-4">
            <div className="bg-white border border-slate-200/80 rounded-xl shadow-[0_1px_2px_rgba(15,23,42,0.03)] p-5 sm:p-6 space-y-4">
              <div className="grid grid-cols-1 md:grid-cols-4 gap-3 text-xs">
                <input
                  value={semQuery}
                  onChange={(e) => setSemQuery(e.target.value)}
                  placeholder="Describe meaning (e.g. hardware workstation invoice with math error)..."
                  className="md:col-span-2 w-full min-w-0 h-9 px-3 border border-slate-200 rounded-lg bg-white hover:border-slate-300"
                />
                <input
                  value={semSupplier}
                  onChange={(e) => setSemSupplier(e.target.value)}
                  placeholder="Filter Supplier"
                  className="w-full min-w-0 h-9 px-3 border border-slate-200 rounded-lg bg-white hover:border-slate-300"
                />
                <input
                  value={semCurrency}
                  onChange={(e) => setSemCurrency(e.target.value)}
                  placeholder="Filter Currency"
                  className="w-full min-w-0 h-9 px-3 font-mono border border-slate-200 rounded-lg bg-white hover:border-slate-300"
                />
              </div>
              <button
                type="button"
                disabled={!semQuery.trim()}
                onClick={runSemantic}
                className="inline-flex items-center gap-2 px-4 py-2.5 text-xs font-semibold text-white bg-blue-700 rounded-lg hover:bg-blue-800 disabled:opacity-50 whitespace-nowrap cursor-pointer shadow-xs"
              >
                <Search className="w-3.5 h-3.5 shrink-0" />
                <span>Run pgvector Semantic Search</span>
              </button>
            </div>

            <div className="bg-white border border-slate-200/80 rounded-xl shadow-[0_1px_2px_rgba(15,23,42,0.03)] divide-y divide-slate-100">
              {semResults.length === 0 ? (
                <p className="p-8 text-center text-xs text-slate-500">Semantic cosine matches will appear here.</p>
              ) : (
                semResults.map((r, i) => (
                  <div key={i} className="p-5 space-y-1.5 text-xs min-w-0 hover:bg-slate-50/80">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <Link href={`/documents/${r.id}`} className="font-semibold text-blue-700 hover:underline break-all">
                        {String(r.filename)}
                      </Link>
                      <span className="font-mono tabular-nums text-slate-600 font-medium whitespace-nowrap shrink-0">
                        Similarity {String(r.score ?? "")}
                      </span>
                    </div>
                    <p className="text-slate-600 break-words leading-relaxed">{String(r.snippet || "")}</p>
                  </div>
                ))
              )}
            </div>
          </div>
        )}

        {tab === "audit" && (
          <div className="bg-white border border-slate-200/80 rounded-xl shadow-[0_1px_2px_rgba(15,23,42,0.03)] overflow-hidden">
            <div className="overflow-x-auto">
              <table className="min-w-full text-xs">
                <thead className="bg-slate-50/70 border-b border-slate-200/80 text-slate-500">
                  <tr>
                    <th className="px-5 py-3 text-left font-semibold whitespace-nowrap">Timestamp</th>
                    <th className="px-5 py-3 text-left font-semibold whitespace-nowrap">Actor</th>
                    <th className="px-5 py-3 text-left font-semibold whitespace-nowrap">Action</th>
                    <th className="px-5 py-3 text-left font-semibold whitespace-nowrap">Target</th>
                    <th className="px-5 py-3 text-left font-semibold whitespace-nowrap">Details</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {(auditData?.results ?? []).map((log: Record<string, unknown>) => (
                    <tr key={String(log.id)} className="hover:bg-slate-50/80">
                      <td className="px-5 py-3.5 font-mono text-slate-500 whitespace-nowrap">
                        {new Date(String(log.created_at)).toLocaleString()}
                      </td>
                      <td className="px-5 py-3.5 text-slate-800 whitespace-nowrap">{String(log.user_email)}</td>
                      <td className="px-5 py-3.5 font-mono font-medium text-slate-950 whitespace-nowrap">
                        {String(log.action)}
                      </td>
                      <td className="px-5 py-3.5 font-mono text-slate-600 whitespace-nowrap">
                        {String(log.target_type)}:{String(log.target_id).slice(0, 8)}
                      </td>
                      <td
                        className="px-5 py-3.5 font-mono text-[11px] text-slate-600 max-w-md truncate"
                        title={JSON.stringify(log.details)}
                      >
                        {JSON.stringify(log.details)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </div>
    </AppShell>
  );
}
