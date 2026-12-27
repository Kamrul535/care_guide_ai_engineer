"use client";

import { FileText, UploadCloud, X } from "lucide-react";
import Link from "next/link";
import React, { useState } from "react";
import { AppShell } from "@/components/AppShell";
import { StatusLabel } from "@/components/StatusLabel";
import { apiClient } from "@/services/api";

interface UploadReceipt {
  accepted: boolean;
  document_id?: string;
  job_id?: string;
  filename: string;
  status: string;
  dead_letter?: boolean;
  error?: string;
}

export default function UploadPage() {
  const [files, setFiles] = useState<File[]>([]);
  const [dragging, setDragging] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [receipts, setReceipts] = useState<UploadReceipt[]>([]);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const handleUpload = async () => {
    if (!files.length) return;
    setUploading(true);
    setErrorMsg(null);
    try {
      const form = new FormData();
      files.forEach((f) => form.append("files", f));
      const res = await apiClient.post("/documents/upload/", form);
      setReceipts(res.data.uploaded || []);
      setFiles([]);
    } catch (err: unknown) {
      const msg = (err as { response?: { data?: { detail?: string } } })?.response?.data?.detail;
      setErrorMsg(msg || "Upload failed. Check file size limits and ensure you are signed in.");
    } finally {
      setUploading(false);
    }
  };

  const handleDrop = (e: React.DragEvent<HTMLLabelElement>) => {
    e.preventDefault();
    setDragging(false);
    const dropped = Array.from(e.dataTransfer.files || []);
    if (dropped.length > 0) {
      setFiles(dropped);
    }
  };

  return (
    <AppShell>
      <div className="space-y-6">
        <div className="min-w-0">
          <h1 className="font-display text-2xl font-bold tracking-tight text-slate-950">Document Upload</h1>
          <p className="text-[13px] text-slate-500 mt-1">
            Supports digital PDFs, scanned PDFs, JPG/JPEG, PNG, TIFF, XLSX, XLS, and CSV. Corrupted payloads are
            isolated in the Dead-Letter Queue.
          </p>
        </div>

        <div className="bg-white border border-slate-200/80 rounded-xl shadow-[0_1px_2px_rgba(15,23,42,0.03)] p-5 sm:p-6 space-y-5">
          <label
            onDragOver={(e) => {
              e.preventDefault();
              setDragging(true);
            }}
            onDragLeave={() => setDragging(false)}
            onDrop={handleDrop}
            className={`border-2 border-dashed rounded-xl p-8 sm:p-10 flex flex-col items-center justify-center gap-3 cursor-pointer text-center ${
              dragging
                ? "border-blue-600 bg-blue-50/50"
                : "border-slate-300 bg-slate-50/40 hover:border-blue-600 hover:bg-blue-50/20"
            }`}
          >
            <div className="w-11 h-11 rounded-xl bg-blue-50 text-blue-700 flex items-center justify-center">
              <UploadCloud className="w-5 h-5" />
            </div>
            <div className="space-y-1">
              <p className="text-sm font-semibold text-slate-900">
                Drop financial documents here or click to browse
              </p>
              <p className="text-xs text-slate-500">PDF · PNG · JPG · TIFF · XLSX · XLS · CSV</p>
            </div>
            <input
              type="file"
              multiple
              accept=".pdf,.jpg,.jpeg,.png,.tif,.tiff,.xlsx,.xls,.csv"
              onChange={(e) => setFiles(Array.from(e.target.files || []))}
              className="hidden"
            />
          </label>

          {files.length > 0 && (
            <div className="border-t border-slate-200/80 pt-4 space-y-2.5 text-xs">
              <p className="font-semibold text-slate-800">Selected files ({files.length})</p>
              <div className="divide-y divide-slate-100 border border-slate-200/80 rounded-lg overflow-hidden">
                {files.map((f, i) => (
                  <div key={i} className="px-3.5 py-2.5 flex items-center justify-between gap-4 text-slate-600 min-w-0 bg-slate-50/40">
                    <span className="flex items-center gap-2.5 min-w-0">
                      <FileText className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                      <span className="truncate font-medium text-slate-900">{f.name}</span>
                    </span>
                    <div className="flex items-center gap-3 shrink-0">
                      <span className="font-mono tabular-nums text-slate-500 whitespace-nowrap">
                        {(f.size / 1024).toFixed(1)} KB
                      </span>
                      <button
                        type="button"
                        onClick={() => setFiles((prev) => prev.filter((_, idx) => idx !== i))}
                        aria-label={`Remove ${f.name}`}
                        className="text-slate-400 hover:text-red-700 p-0.5 rounded"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          <div className="flex flex-wrap items-center gap-4 pt-1">
            <button
              type="button"
              onClick={handleUpload}
              disabled={!files.length || uploading}
              className="px-4 py-2.5 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-lg disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer shadow-xs"
            >
              {uploading ? "Uploading & Enqueuing..." : `Upload & Process (${files.length})`}
            </button>
            <Link
              href="/processing"
              className="text-xs font-semibold text-blue-700 hover:text-blue-800 hover:underline whitespace-nowrap"
            >
              Monitor Processing Jobs
            </Link>
          </div>

          {errorMsg && (
            <p className="text-xs text-red-700 bg-red-50 border border-red-200/80 p-3.5 rounded-lg break-words">
              {errorMsg}
            </p>
          )}
        </div>

        {receipts.length > 0 && (
          <div className="bg-white border border-slate-200/80 rounded-xl shadow-[0_1px_2px_rgba(15,23,42,0.03)] overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200/80 font-display text-sm font-semibold text-slate-950">
              Ingestion Receipts ({receipts.length})
            </div>
            <div className="divide-y divide-slate-100">
              {receipts.map((r, i) => (
                <div
                  key={i}
                  className="px-5 py-3.5 flex flex-wrap items-center justify-between gap-3 text-xs min-w-0 hover:bg-slate-50/70"
                >
                  <div className="space-y-1 min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 min-w-0">
                      <span className="font-semibold text-slate-900 truncate max-w-full">{r.filename}</span>
                      <StatusLabel status={r.dead_letter ? "CORRUPTED_FILE · DEAD_LETTER" : r.status} />
                    </div>
                    {r.error && <p className="text-red-700 break-words">{r.error}</p>}
                  </div>
                  <div className="flex items-center gap-4 shrink-0">
                    {r.document_id && (
                      <Link
                        href={`/documents/${r.document_id}`}
                        className="text-blue-700 font-semibold hover:underline whitespace-nowrap"
                      >
                        Inspect
                      </Link>
                    )}
                    {r.dead_letter && (
                      <Link
                        href="/processing?tab=dlq"
                        className="text-amber-700 font-semibold hover:underline whitespace-nowrap"
                      >
                        View DLQ
                      </Link>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    </AppShell>
  );
}
