"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { SlidersHorizontal } from "lucide-react";
import { useEffect, useState } from "react";
import { AppShell } from "@/components/AppShell";
import { apiClient } from "@/services/api";

interface EvalRun {
  id: string;
  sample_count: number;
  field_accuracy: number;
  precision: number;
  recall: number;
  f1_score: number;
  validation_accuracy: number;
  p50_processing_ms: number;
  p95_processing_ms: number;
  avg_processing_ms: number;
  success_rate: number;
  failure_rate: number;
  sample_limitation_note: string;
  results: Array<{ id: string; passed: boolean; latency_ms: number; error?: string }>;
  created_at: string;
}

export default function SettingsPage() {
  const qc = useQueryClient();
  const [tolerance, setTolerance] = useState("0.02");
  const [missingCustomerSeverity, setMissingCustomerSeverity] = useState<"error" | "warning">("error");
  const [maxUploadMb, setMaxUploadMb] = useState("50");
  const [pdfBatchSize, setPdfBatchSize] = useState("20");
  const [savedMsg, setSavedMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [evalError, setEvalError] = useState<string | null>(null);

  const { data: settingsData } = useQuery({
    queryKey: ["org-settings"],
    queryFn: async () => (await apiClient.get("/organization/settings/")).data,
  });

  const { data: evalData } = useQuery({
    queryKey: ["evaluation-runs"],
    queryFn: async () => (await apiClient.get("/evaluation/")).data,
  });

  useEffect(() => {
    if (settingsData) {
      setTolerance(String(settingsData.rounding_tolerance ?? "0.02"));
      setMissingCustomerSeverity(settingsData.missing_customer_severity === "warning" ? "warning" : "error");
      setMaxUploadMb(String(settingsData.max_upload_mb ?? "50"));
      setPdfBatchSize(String(settingsData.pdf_batch_size ?? "20"));
    }
  }, [settingsData]);

  const savePolicy = useMutation({
    mutationFn: () =>
      apiClient.patch("/organization/settings/", {
        rounding_tolerance: tolerance,
        missing_customer_severity: missingCustomerSeverity,
        max_upload_mb: Number(maxUploadMb),
        pdf_batch_size: Number(pdfBatchSize),
      }),
    onSuccess: () => {
      setSavedMsg({ ok: true, text: "Validation policy saved." });
      qc.invalidateQueries({ queryKey: ["org-settings"] });
    },
    onError: () => {
      setSavedMsg({ ok: false, text: "Failed to save policy settings." });
    },
  });

  const runEval = useMutation({
    mutationFn: () => apiClient.post("/evaluation/run/"),
    onSuccess: () => {
      setEvalError(null);
      qc.invalidateQueries({ queryKey: ["evaluation-runs"] });
    },
    onError: (err: unknown) => {
      const msg = (err as { response?: { data?: { detail?: string } } })?.response?.data?.detail;
      setEvalError(msg || "Benchmark evaluation failed. Ensure GEMINI_API_KEY is set on the Django backend.");
    },
  });

  const runs: EvalRun[] = evalData?.runs ?? [];
  const latest = runs[0];

  return (
    <AppShell>
      <div className="space-y-6">
        <div className="min-w-0">
          <h1 className="font-display text-2xl font-bold tracking-tight text-slate-950">
            Organization Policy &amp; Evaluation Benchmark
          </h1>
          <p className="text-[13px] text-slate-500 mt-1">
            Configure deterministic validation rules and run live labeled extraction benchmarks.
          </p>
        </div>

        <div className="bg-white border border-slate-200/80 rounded-xl shadow-[0_1px_2px_rgba(15,23,42,0.03)] p-5 sm:p-6 space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200/80 pb-3.5">
            <h2 className="font-display text-sm font-semibold text-slate-950 flex items-center gap-2">
              <SlidersHorizontal className="w-4 h-4 text-slate-400" />
              <span>Validation &amp; Processing Policy</span>
            </h2>
            {savedMsg && (
              <span className={`text-xs font-medium ${savedMsg.ok ? "text-emerald-700" : "text-red-700"}`}>
                {savedMsg.text}
              </span>
            )}
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 text-xs">
            <div className="min-w-0">
              <label className="block font-medium text-slate-700 mb-1.5">Rounding Tolerance</label>
              <input
                value={tolerance}
                onChange={(e) => setTolerance(e.target.value)}
                className="w-full min-w-0 h-9 px-3 font-mono tabular-nums border border-slate-200 rounded-lg bg-white hover:border-slate-300"
              />
            </div>
            <div className="min-w-0">
              <label className="block font-medium text-slate-700 mb-1.5">Missing Customer Policy</label>
              <select
                value={missingCustomerSeverity}
                onChange={(e) => setMissingCustomerSeverity(e.target.value as "error" | "warning")}
                className="w-full min-w-0 h-9 px-3 border border-slate-200 rounded-lg bg-white hover:border-slate-300"
              >
                <option value="error">ERROR (Strict)</option>
                <option value="warning">WARNING (Advisory)</option>
              </select>
            </div>
            <div className="min-w-0">
              <label className="block font-medium text-slate-700 mb-1.5">Max Upload Size (MB)</label>
              <input
                value={maxUploadMb}
                onChange={(e) => setMaxUploadMb(e.target.value)}
                className="w-full min-w-0 h-9 px-3 font-mono tabular-nums border border-slate-200 rounded-lg bg-white hover:border-slate-300"
              />
            </div>
            <div className="min-w-0">
              <label className="block font-medium text-slate-700 mb-1.5">PDF Batch Size (Pages)</label>
              <input
                value={pdfBatchSize}
                onChange={(e) => setPdfBatchSize(e.target.value)}
                className="w-full min-w-0 h-9 px-3 font-mono tabular-nums border border-slate-200 rounded-lg bg-white hover:border-slate-300"
              />
            </div>
          </div>
          <button
            type="button"
            onClick={() => savePolicy.mutate()}
            disabled={savePolicy.isPending}
            className="px-4 py-2.5 text-xs font-semibold text-white bg-blue-700 rounded-lg hover:bg-blue-800 whitespace-nowrap cursor-pointer shadow-xs"
          >
            {savePolicy.isPending ? "Saving..." : "Save Policy"}
          </button>
        </div>

        <div className="bg-white border border-slate-200/80 rounded-xl shadow-[0_1px_2px_rgba(15,23,42,0.03)] p-5 sm:p-6 space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div className="min-w-0 flex-1">
              <h2 className="font-display text-sm font-semibold text-slate-950">Benchmark Evaluation Report</h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Measures live precision, recall, F1, exact field accuracy, p50/p95 latency, and success/failure rates.
              </p>
            </div>
            <button
              type="button"
              onClick={() => runEval.mutate()}
              disabled={runEval.isPending}
              className="px-4 py-2.5 text-xs font-semibold text-white bg-blue-700 rounded-lg hover:bg-blue-800 disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer shadow-xs"
            >
              {runEval.isPending ? "Running Evaluation..." : "Run Evaluation Benchmark"}
            </button>
          </div>

          {evalError && (
            <p className="text-xs text-red-700 bg-red-50 border border-red-200/80 p-3.5 rounded-lg break-words">
              {evalError}
            </p>
          )}

          {!latest ? (
            <p className="text-xs text-slate-500">
              No evaluation benchmark has been executed in this database yet. Click &quot;Run Evaluation Benchmark&quot;
              or run <span className="font-mono">python scripts/evaluate_dataset.py</span>.
            </p>
          ) : (
            <div className="space-y-5">
              {/* Hairline-divided single-surface KPI metric strip */}
              <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 xl:grid-cols-6 divide-y sm:divide-y-0 sm:divide-x divide-slate-200/80 border border-slate-200/80 rounded-xl bg-slate-50/50 overflow-hidden">
                <div className="p-4 min-w-0">
                  <p className="text-[11px] font-medium text-slate-500 truncate">Precision / Recall</p>
                  <p className="text-sm font-bold font-mono tabular-nums mt-1.5 text-slate-950 whitespace-nowrap">
                    {(latest.precision * 100).toFixed(1)}% / {(latest.recall * 100).toFixed(1)}%
                  </p>
                </div>
                <div className="p-4 min-w-0">
                  <p className="text-[11px] font-medium text-slate-500 truncate">Field Accuracy / F1</p>
                  <p className="text-sm font-bold font-mono tabular-nums mt-1.5 text-slate-950 whitespace-nowrap">
                    {(latest.field_accuracy * 100).toFixed(1)}% / {(latest.f1_score * 100).toFixed(1)}%
                  </p>
                </div>
                <div className="p-4 min-w-0">
                  <p className="text-[11px] font-medium text-slate-500 truncate">Validation Accuracy</p>
                  <p className="text-sm font-bold font-mono tabular-nums mt-1.5 text-slate-950 whitespace-nowrap">
                    {(latest.validation_accuracy * 100).toFixed(1)}%
                  </p>
                </div>
                <div className="p-4 min-w-0">
                  <p className="text-[11px] font-medium text-slate-500 truncate">p50 / p95 Latency</p>
                  <p className="text-sm font-bold font-mono tabular-nums mt-1.5 text-slate-950 whitespace-nowrap">
                    {latest.p50_processing_ms} / {latest.p95_processing_ms} ms
                  </p>
                </div>
                <div className="p-4 min-w-0">
                  <p className="text-[11px] font-medium text-slate-500 truncate">Success / Failure Rate</p>
                  <p className="text-sm font-bold font-mono tabular-nums mt-1.5 text-slate-950 whitespace-nowrap">
                    {(latest.success_rate * 100).toFixed(0)}% / {(latest.failure_rate * 100).toFixed(0)}%
                  </p>
                </div>
                <div className="p-4 min-w-0">
                  <p className="text-[11px] font-medium text-slate-500 truncate">Sample Size</p>
                  <p className="text-sm font-bold font-mono tabular-nums mt-1.5 text-slate-950 whitespace-nowrap">
                    n = {latest.sample_count}
                  </p>
                </div>
              </div>

              <div className="bg-amber-50/90 border border-amber-200/80 rounded-lg p-3.5 text-xs text-amber-950 break-words">
                <span className="font-semibold">Sample Size Limitation:</span> {latest.sample_limitation_note}
              </div>

              <div className="overflow-x-auto border border-slate-200/80 rounded-xl">
                <table className="min-w-full text-xs">
                  <thead className="bg-slate-50/70 border-b border-slate-200/80 text-slate-500">
                    <tr>
                      <th className="px-4 py-2.5 text-left font-semibold whitespace-nowrap">Fixture ID</th>
                      <th className="px-4 py-2.5 text-left font-semibold whitespace-nowrap">Outcome</th>
                      <th className="px-4 py-2.5 text-right font-semibold whitespace-nowrap">Latency</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {latest.results.map((r) => (
                      <tr key={r.id} className="hover:bg-slate-50/60">
                        <td className="px-4 py-2.5 font-mono text-slate-800 whitespace-nowrap">{r.id}</td>
                        <td
                          className={`px-4 py-2.5 font-mono font-medium ${
                            r.passed ? "text-emerald-700" : "text-red-700"
                          }`}
                        >
                          {r.passed ? "PASSED" : `FAILED${r.error ? `: ${r.error}` : ""}`}
                        </td>
                        <td className="px-4 py-2.5 text-right font-mono tabular-nums text-slate-700 whitespace-nowrap">
                          {r.latency_ms} ms
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      </div>
    </AppShell>
  );
}
