"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { GitCompare } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { AppShell } from "@/components/AppShell";
import { StatusLabel } from "@/components/StatusLabel";
import { apiClient } from "@/services/api";

interface DocOption {
  id: string;
  filename: string;
  file_type: string;
  invoice_number?: string | null;
}

export default function CrossVerificationPage() {
  const qc = useQueryClient();
  const [mode, setMode] = useState<"pdf_excel" | "pdf_pdf">("pdf_excel");
  const [primaryId, setPrimaryId] = useState("");
  const [targetId, setTargetId] = useState("");
  const [sheetName, setSheetName] = useState("");
  const [colInvoice, setColInvoice] = useState("invoice_number");
  const [colSupplier, setColSupplier] = useState("supplier_name");
  const [colSubtotal, setColSubtotal] = useState("subtotal");
  const [colTax, setColTax] = useState("tax");
  const [colTotal, setColTotal] = useState("total");
  const [colCurrency, setColCurrency] = useState("currency");
  const [errMsg, setErrMsg] = useState<string | null>(null);

  const { data: docsData } = useQuery({
    queryKey: ["cross-docs"],
    queryFn: async () => (await apiClient.get("/documents/")).data,
  });

  const { data: verificationsData } = useQuery({
    queryKey: ["verifications"],
    queryFn: async () => (await apiClient.get("/verification/")).data,
  });

  const runMutation = useMutation({
    mutationFn: async () => {
      setErrMsg(null);
      if (mode === "pdf_pdf") {
        return (
          await apiClient.post("/verification/pdf-pdf/", {
            primary_document_id: primaryId,
            target_document_ids: [targetId],
          })
        ).data;
      }
      return (
        await apiClient.post("/verification/pdf-excel/", {
          pdf_document_id: primaryId,
          excel_document_id: targetId,
          column_mapping: {
            ...(sheetName ? { sheet_name: sheetName } : {}),
            invoice_number: colInvoice,
            supplier_name: colSupplier,
            subtotal: colSubtotal,
            tax: colTax,
            total: colTotal,
            currency: colCurrency,
          },
        })
      ).data;
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ["verifications"] }),
    onError: (err: unknown) => {
      const msg = (err as { response?: { data?: { detail?: string } } })?.response?.data?.detail;
      setErrMsg(msg || "Verification failed. Select both documents cleanly.");
    },
  });

  const docs: DocOption[] = docsData?.results ?? [];
  const invoiceDocs = docs.filter((d) => d.file_type !== "spreadsheet");
  const sheetDocs = docs.filter((d) => d.file_type === "spreadsheet");
  const verifications = verificationsData?.results ?? [];

  return (
    <AppShell>
      <div className="space-y-6">
        <div className="min-w-0">
          <h1 className="font-display text-2xl font-bold tracking-tight text-slate-950">
            Cross-Document Verification
          </h1>
          <p className="text-[13px] text-slate-500 mt-1">
            Compare PDF/image invoices against another PDF or an XLSX/CSV summary ledger. Conflicts automatically emit
            CROSS_DOCUMENT_MISMATCH findings.
          </p>
        </div>

        <div className="bg-white border border-slate-200/80 rounded-xl shadow-[0_1px_2px_rgba(15,23,42,0.03)] p-5 sm:p-6 space-y-5">
          <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg w-fit max-w-full overflow-x-auto">
            <button
              type="button"
              onClick={() => {
                setMode("pdf_excel");
                setTargetId("");
              }}
              className={`px-3.5 py-1.5 text-xs font-semibold rounded-md whitespace-nowrap shrink-0 cursor-pointer ${
                mode === "pdf_excel" ? "bg-white text-slate-950 shadow-xs" : "text-slate-600 hover:text-slate-900"
              }`}
            >
              PDF vs XLSX / CSV Ledger
            </button>
            <button
              type="button"
              onClick={() => {
                setMode("pdf_pdf");
                setTargetId("");
              }}
              className={`px-3.5 py-1.5 text-xs font-semibold rounded-md whitespace-nowrap shrink-0 cursor-pointer ${
                mode === "pdf_pdf" ? "bg-white text-slate-950 shadow-xs" : "text-slate-600 hover:text-slate-900"
              }`}
            >
              PDF vs PDF
            </button>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
            <div className="min-w-0">
              <label className="block font-semibold text-slate-700 mb-1.5">Primary Invoice Document</label>
              <select
                value={primaryId}
                onChange={(e) => setPrimaryId(e.target.value)}
                className="w-full min-w-0 h-10 px-3 border border-slate-200 rounded-lg bg-white hover:border-slate-300"
              >
                <option value="">Select primary invoice...</option>
                {invoiceDocs.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.filename} {d.invoice_number ? `(${d.invoice_number})` : ""}
                  </option>
                ))}
              </select>
            </div>
            <div className="min-w-0">
              <label className="block font-semibold text-slate-700 mb-1.5">
                {mode === "pdf_excel" ? "Target Spreadsheet (XLSX / XLS / CSV)" : "Target Invoice PDF / Image"}
              </label>
              <select
                value={targetId}
                onChange={(e) => setTargetId(e.target.value)}
                className="w-full min-w-0 h-10 px-3 border border-slate-200 rounded-lg bg-white hover:border-slate-300"
              >
                <option value="">Select target document...</option>
                {(mode === "pdf_excel" ? sheetDocs : invoiceDocs).map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.filename}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {mode === "pdf_excel" && (
            <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-4 gap-3.5 text-xs border-t border-slate-200/80 pt-4">
              <div className="min-w-0">
                <label className="block font-medium text-slate-600 mb-1">Sheet Name (optional)</label>
                <input
                  value={sheetName}
                  onChange={(e) => setSheetName(e.target.value)}
                  placeholder="Invoices_Summary or CSV (...)"
                  className="w-full min-w-0 h-9 px-3 font-mono border border-slate-200 rounded-lg bg-white hover:border-slate-300"
                />
              </div>
              <div className="min-w-0">
                <label className="block font-medium text-slate-600 mb-1">Invoice # Column</label>
                <input
                  value={colInvoice}
                  onChange={(e) => setColInvoice(e.target.value)}
                  className="w-full min-w-0 h-9 px-3 font-mono border border-slate-200 rounded-lg bg-white hover:border-slate-300"
                />
              </div>
              <div className="min-w-0">
                <label className="block font-medium text-slate-600 mb-1">Supplier Column</label>
                <input
                  value={colSupplier}
                  onChange={(e) => setColSupplier(e.target.value)}
                  className="w-full min-w-0 h-9 px-3 font-mono border border-slate-200 rounded-lg bg-white hover:border-slate-300"
                />
              </div>
              <div className="min-w-0">
                <label className="block font-medium text-slate-600 mb-1">Subtotal Column</label>
                <input
                  value={colSubtotal}
                  onChange={(e) => setColSubtotal(e.target.value)}
                  className="w-full min-w-0 h-9 px-3 font-mono border border-slate-200 rounded-lg bg-white hover:border-slate-300"
                />
              </div>
              <div className="min-w-0">
                <label className="block font-medium text-slate-600 mb-1">Tax Column</label>
                <input
                  value={colTax}
                  onChange={(e) => setColTax(e.target.value)}
                  className="w-full min-w-0 h-9 px-3 font-mono border border-slate-200 rounded-lg bg-white hover:border-slate-300"
                />
              </div>
              <div className="min-w-0">
                <label className="block font-medium text-slate-600 mb-1">Total Column</label>
                <input
                  value={colTotal}
                  onChange={(e) => setColTotal(e.target.value)}
                  className="w-full min-w-0 h-9 px-3 font-mono border border-slate-200 rounded-lg bg-white hover:border-slate-300"
                />
              </div>
              <div className="min-w-0">
                <label className="block font-medium text-slate-600 mb-1">Currency Column</label>
                <input
                  value={colCurrency}
                  onChange={(e) => setColCurrency(e.target.value)}
                  className="w-full min-w-0 h-9 px-3 font-mono border border-slate-200 rounded-lg bg-white hover:border-slate-300"
                />
              </div>
            </div>
          )}

          {errMsg && (
            <p className="text-xs text-red-700 bg-red-50 border border-red-200/80 p-3.5 rounded-lg break-words">
              {errMsg}
            </p>
          )}

          <button
            type="button"
            disabled={!primaryId || !targetId || runMutation.isPending}
            onClick={() => runMutation.mutate()}
            className="inline-flex items-center gap-2 px-4 py-2.5 text-xs font-semibold text-white bg-blue-700 rounded-lg hover:bg-blue-800 disabled:opacity-50 whitespace-nowrap cursor-pointer shadow-xs"
          >
            <GitCompare className="w-3.5 h-3.5 shrink-0" />
            <span>{runMutation.isPending ? "Running Comparison..." : "Run Cross-Verification"}</span>
          </button>
        </div>

        <div className="space-y-4">
          <h2 className="font-display text-sm font-semibold text-slate-950">
            Verification History ({verifications.length})
          </h2>
          {verifications.length === 0 ? (
            <div className="bg-white border border-slate-200/80 rounded-xl p-8 text-center text-xs text-slate-500">
              No cross-verification runs yet. Matching PDF vs XLSX/CSV uploads also auto-verify automatically.
            </div>
          ) : (
            verifications.map((cv: Record<string, unknown>) => {
              const summary = (cv.summary || {}) as Record<string, string>;
              const resList = (cv.results || []) as Array<Record<string, string | null>>;
              return (
                <div
                  key={String(cv.id)}
                  className="bg-white border border-slate-200/80 rounded-xl shadow-[0_1px_2px_rgba(15,23,42,0.03)] overflow-hidden"
                >
                  <div className="px-5 py-3.5 border-b border-slate-200/80 flex flex-wrap items-center justify-between gap-3 text-xs bg-slate-50/70">
                    <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 min-w-0 flex-1">
                      <span className="font-mono font-semibold text-slate-600 shrink-0">
                        {String(cv.mode).toUpperCase()}
                      </span>
                      <span aria-hidden="true" className="text-slate-300">·</span>
                      <Link
                        href={`/documents/${cv.primary_document_id}`}
                        className="font-semibold text-blue-700 hover:underline truncate max-w-[240px]"
                      >
                        {summary.primary_filename}
                      </Link>
                      <span className="text-slate-400 shrink-0">vs</span>
                      <Link
                        href={`/documents/${cv.target_document_id}`}
                        className="font-semibold text-blue-700 hover:underline truncate max-w-[240px]"
                      >
                        {summary.target_filename}
                      </Link>
                    </div>
                    <div className="flex items-center gap-3 shrink-0">
                      <span className="font-mono tabular-nums text-slate-600 font-medium whitespace-nowrap">
                        Match {Math.round(Number(cv.match_score || 0) * 100)}%
                      </span>
                      <StatusLabel status={String(cv.status)} />
                    </div>
                  </div>
                  <div className="overflow-x-auto">
                    <table className="min-w-full text-xs">
                      <thead className="border-b border-slate-100 text-slate-500">
                        <tr>
                          <th className="px-5 py-2.5 text-left font-semibold whitespace-nowrap">Field</th>
                          <th className="px-5 py-2.5 text-left font-semibold whitespace-nowrap">Primary Value</th>
                          <th className="px-5 py-2.5 text-left font-semibold whitespace-nowrap">Target Value</th>
                          <th className="px-5 py-2.5 text-right font-semibold whitespace-nowrap">Diff</th>
                          <th className="px-5 py-2.5 text-left font-semibold whitespace-nowrap">Result</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {resList.map((r, i) => (
                          <tr key={i} className="hover:bg-slate-50/60">
                            <td className="px-5 py-2.5 font-mono text-slate-800 whitespace-nowrap">{r.field_name}</td>
                            <td className="px-5 py-2.5 font-mono text-slate-700 max-w-[200px] truncate">
                              {r.primary_value ?? "null"}
                            </td>
                            <td className="px-5 py-2.5 font-mono text-slate-700 max-w-[200px] truncate">
                              {r.target_value ?? "null"}
                            </td>
                            <td className="px-5 py-2.5 text-right font-mono tabular-nums text-slate-700 whitespace-nowrap">
                              {r.difference_value ?? "—"}
                            </td>
                            <td className="px-5 py-2.5 whitespace-nowrap">
                              <StatusLabel status={r.status} />
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              );
            })
          )}
        </div>
      </div>
    </AppShell>
  );
}
