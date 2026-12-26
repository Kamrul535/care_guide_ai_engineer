"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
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
  const [savedMsg, setSavedMsg] = useState<string | null>(null);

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
      setSavedMsg("Validation policy saved.");
      qc.invalidateQueries({ queryKey: ["org-settings"] });
    },
  });

  const runEval = useMutation({
    mutationFn: () => apiClient.post("/evaluation/run/"),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["evaluation-runs"] }),
  });

  const runs: EvalRun[] = evalData?.runs ?? [];
  const latest = runs[0];

  return (
    <AppShell>
      <div className="space-y-6">
        <div>
          <h1 className="font-display text-2xl font-bold text-slate-900">Organization Policy &amp; Evaluation Benchmark</h1>
          <p className="text-xs text-slate-500 mt-0.5">
            Configure deterministic validation rules and run live labeled extraction benchmarks.
          </p>
        </div>

        <div className="bg-white border border-slate-200 rounded-lg p-6 space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold text-slate-900">Validation &amp; Processing Policy</h2>
            {savedMsg && <span className="text-xs text-emerald-700">{savedMsg}</span>}
          </div>
          <div className="grid grid-cols-1 md:grid-cols-4 gap-4 text-xs">
            <div>
              <label className="block font-medium text-slate-700 mb-1">Rounding Tolerance</label>
              <input value={tolerance} onChange={(e) => setTolerance(e.target.value)} className="w-full px-3 py-2 font-mono border border-slate-300 rounded" />
            </div>
            <div>
              <label className="block font-medium text-slate-700 mb-1">Missing Customer Policy</label>
              <select
                value={missingCustomerSeverity}
                onChange={(e) => setMissingCustomerSeverity(e.target.value as "error" | "warning")}
                className="w-full px-3 py-2 border border-slate-300 rounded bg-white"
              >
                <option value="error">ERROR (Strict)</option>
                <option value="warning">WARNING (Advisory)</option>
              </select>
            </div>
            <div>
              <label className="block font-medium text-slate-700 mb-1">Max Upload Size (MB)</label>
              <input value={maxUploadMb} onChange={(e) => setMaxUploadMb(e.target.value)} className="w-full px-3 py-2 font-mono border border-slate-300 rounded" />
            </div>
            <div>
              <label className="block font-medium text-slate-700 mb-1">PDF Batch Size (Pages)</label>
              <input value={pdfBatchSize} onChange={(e) => setPdfBatchSize(e.target.value)} className="w-full px-3 py-2 font-mono border border-slate-300 rounded" />
            </div>
          </div>
          <button
            type="button"
            onClick={() => savePolicy.mutate()}
            disabled={savePolicy.isPending}
            className="px-4 py-2 text-xs font-medium text-white bg-blue-700 rounded hover:bg-blue-800"
          >
            {savePolicy.isPending ? "Saving..." : "Save Policy"}
          </button>
        </div>

        <div className="bg-white border border-slate-200 rounded-lg p-6 space-y-5">
          <div className="flex items-center justify-between gap-4">
            <div>
              <h2 className="text-sm font-semibold text-slate-900">Benchmark Evaluation Report</h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Measures live precision, recall, F1, exact field accuracy, p50/p95 latency, and success/failure rates.
              </p>
            </div>
            <button
              type="button"
              onClick={() => runEval.mutate()}
              disabled={runEval.isPending}
              className="px-4 py-2 text-xs font-medium text-white bg-blue-700 rounded hover:bg-blue-800 disabled:opacity-50"
            >
              {runEval.isPending ? "Running Evaluation..." : "Run Evaluation Benchmark"}
            </button>
          </div>

          {!latest ? (
            <p className="text-xs text-slate-500">
              No evaluation benchmark has been executed in this database yet. Click &quot;Run Evaluation Benchmark&quot; or run{" "}
              <span className="font-mono">python scripts/evaluate_dataset.py</span>.
            </p>
          ) : (
            <div className="space-y-4">
              <div className="grid grid-cols-2 md:grid-cols-4 lg:grid-cols-6 gap-3">
                <div className="border border-slate-200 rounded p-3">
                  <p className="text-[11px] text-slate-500">Precision / Recall</p>
                  <p className="text-base font-bold font-mono tabular-nums mt-0.5">
                    {(latest.precision * 100).toFixed(1)}% / {(latest.recall * 100).toFixed(1)}%
                  </p>
                </div>
                <div className="border border-slate-200 rounded p-3">
                  <p className="text-[11px] text-slate-500">Field Accuracy / F1</p>
                  <p className="text-base font-bold font-mono tabular-nums mt-0.5">
                    {(latest.field_accuracy * 100).toFixed(1)}% / {(latest.f1_score * 100).toFixed(1)}%
                  </p>
                </div>
                <div className="border border-slate-200 rounded p-3">
                  <p className="text-[11px] text-slate-500">Validation Accuracy</p>
                  <p className="text-base font-bold font-mono tabular-nums mt-0.5">{(latest.validation_accuracy * 100).toFixed(1)}%</p>
                </div>
                <div className="border border-slate-200 rounded p-3">
                  <p className="text-[11px] text-slate-500">p50 / p95 Latency</p>
                  <p className="text-base font-bold font-mono tabular-nums mt-0.5">
                    {latest.p50_processing_ms} / {latest.p95_processing_ms} ms
                  </p>
                </div>
                <div className="border border-slate-200 rounded p-3">
                  <p className="text-[11px] text-slate-500">Success / Failure Rate</p>
                  <p className="text-base font-bold font-mono tabular-nums mt-0.5">
                    {(latest.success_rate * 100).toFixed(0)}% / {(latest.failure_rate * 100).toFixed(0)}%
                  </p>
                </div>
                <div className="border border-slate-200 rounded p-3">
                  <p className="text-[11px] text-slate-500">Sample Size</p>
                  <p className="text-base font-bold font-mono tabular-nums mt-0.5">n = {latest.sample_count}</p>
                </div>
              </div>

              <div className="bg-amber-50 border border-amber-200 rounded p-3 text-xs text-amber-900">
                <span className="font-semibold">Sample Size Limitation:</span> {latest.sample_limitation_note}
              </div>

              <table className="min-w-full text-xs border border-slate-200">
                <thead className="bg-slate-50 border-b border-slate-200">
                  <tr>
                    <th className="px-3 py-2 text-left font-medium">Fixture ID</th>
                    <th className="px-3 py-2 text-left font-medium">Outcome</th>
                    <th className="px-3 py-2 text-right font-medium">Latency</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {latest.results.map((r) => (
                    <tr key={r.id}>
                      <td className="px-3 py-2 font-mono">{r.id}</td>
                      <td className={`px-3 py-2 font-mono ${r.passed ? "text-emerald-700" : "text-red-700"}`}>
                        {r.passed ? "PASSED" : `FAILED${r.error ? `: ${r.error}` : ""}`}
                      </td>
                      <td className="px-3 py-2 text-right font-mono tabular-nums">{r.latency_ms} ms</td>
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
