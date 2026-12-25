import React, { useEffect, useState } from 'react';
import { GitCompare } from 'lucide-react';
import { api } from '../lib/apiClient';
import type { CrossVerificationItem, DocumentListItem } from '../types/api';
import { StatusLabel } from './StatusLabel';

interface CrossVerifyViewProps {
  documents: DocumentListItem[];
}

export function CrossVerifyView({ documents }: CrossVerifyViewProps) {
  const [mode, setMode] = useState<'pdf_pdf' | 'pdf_excel'>('pdf_pdf');
  const [primaryPdfId, setPrimaryPdfId] = useState('');
  const [targetPdfIds, setTargetPdfIds] = useState<string[]>([]);
  const [excelDocId, setExcelDocId] = useState('');
  const [sheetOptions, setSheetOptions] = useState<Array<{ sheetName: string; headers: string[] }>>([]);
  const [mapping, setMapping] = useState({
    sheet_name: '',
    invoice_number: '',
    supplier_name: '',
    invoice_date: '',
    subtotal: '',
    tax: '',
    total: '',
    currency: '',
  });
  const [history, setHistory] = useState<CrossVerificationItem[]>([]);
  const [activeReport, setActiveReport] = useState<CrossVerificationItem | null>(null);
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const pdfDocs = documents.filter((d) => d.file_type === 'pdf' || d.file_type === 'image');
  const sheetDocs = documents.filter((d) => d.file_type === 'spreadsheet');

  const loadHistory = async () => {
    try {
      const res = await api.listVerifications();
      setHistory(res.results);
    } catch {
      // ignore
    }
  };

  useEffect(() => {
    void loadHistory();
  }, []);

  useEffect(() => {
    if (!excelDocId) {
      setSheetOptions([]);
      return;
    }
    void api
      .getDocument(excelDocId)
      .then((res) => {
        const sheets = res.extracted_text?.structured?.sheets ?? [];
        setSheetOptions(sheets.map((s) => ({ sheetName: s.sheetName, headers: s.headers })));
        if (sheets.length > 0) {
          const headers = sheets[0].headers;
          const guess = (terms: string[]) =>
            headers.find((h) => terms.some((t) => h.toLowerCase().includes(t))) || '';
          setMapping({
            sheet_name: sheets[0].sheetName,
            invoice_number: guess(['invoice', 'inv']),
            supplier_name: guess(['supplier', 'vendor']),
            invoice_date: guess(['date']),
            subtotal: guess(['subtotal', 'net']),
            tax: guess(['tax', 'vat']),
            total: guess(['total', 'amount', 'gross']),
            currency: guess(['curr']),
          });
        }
      })
      .catch((err) => {
        setError(err instanceof Error ? err.message : 'Failed to inspect spreadsheet sheets.');
      });
  }, [excelDocId]);

  const handleRunPdfPdf = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setRunning(true);
    try {
      const res = await api.verifyPdfToPdf(primaryPdfId, targetPdfIds);
      if (res.verifications[0]) setActiveReport(res.verifications[0]);
      await loadHistory();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'PDF-to-PDF verification failed.');
    } finally {
      setRunning(false);
    }
  };

  const handleRunPdfExcel = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setRunning(true);
    try {
      const cleanMap: Record<string, string> = {};
      Object.entries(mapping).forEach(([k, v]) => {
        if (v) cleanMap[k] = v;
      });
      const report = await api.verifyPdfToExcel(primaryPdfId, excelDocId, cleanMap);
      setActiveReport(report);
      await loadHistory();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'PDF-to-Excel verification failed.');
    } finally {
      setRunning(false);
    }
  };

  const currentHeaders =
    sheetOptions.find((s) => s.sheetName === mapping.sheet_name)?.headers ?? sheetOptions[0]?.headers ?? [];

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-bold text-slate-900">Cross-Document Verification</h2>
          <p className="text-sm text-slate-600 mt-0.5">
            Compare extracted PDF invoices against other PDFs or map arbitrary Excel/CSV columns for ledger reconciliation.
          </p>
        </div>

        <div className="flex bg-slate-100 p-1 rounded-md border border-slate-200">
          <button
            type="button"
            onClick={() => {
              setMode('pdf_pdf');
              setError(null);
            }}
            className={`px-3 py-1.5 text-xs font-medium rounded whitespace-nowrap ${
              mode === 'pdf_pdf' ? 'bg-white text-slate-900' : 'text-slate-600'
            }`}
          >
            PDF to PDF
          </button>
          <button
            type="button"
            onClick={() => {
              setMode('pdf_excel');
              setError(null);
            }}
            className={`px-3 py-1.5 text-xs font-medium rounded whitespace-nowrap ${
              mode === 'pdf_excel' ? 'bg-white text-slate-900' : 'text-slate-600'
            }`}
          >
            PDF to Excel / CSV
          </button>
        </div>
      </div>

      {error && (
        <div className="p-3 bg-red-50 border border-red-200 rounded-md text-xs text-red-700" role="alert">
          {error}
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        <div className="lg:col-span-5 bg-white border border-slate-200 rounded-lg p-5">
          {mode === 'pdf_pdf' ? (
            <form onSubmit={handleRunPdfPdf} className="space-y-4">
              <h3 className="text-sm font-semibold text-slate-900">Select PDF Invoices to Compare</h3>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Primary Invoice Document</label>
                <select
                  required
                  value={primaryPdfId}
                  onChange={(e) => setPrimaryPdfId(e.target.value)}
                  className="w-full px-3 py-2 text-xs border border-slate-300 rounded-md bg-white"
                >
                  <option value="">Choose primary document...</option>
                  {pdfDocs.map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.filename} ({d.invoice_number || 'No Inv #'})
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Comparison Document(s)</label>
                <div className="border border-slate-200 rounded-md max-h-48 overflow-y-auto divide-y divide-slate-100">
                  {pdfDocs
                    .filter((d) => d.id !== primaryPdfId)
                    .map((d) => {
                      const checked = targetPdfIds.includes(d.id);
                      return (
                        <label key={d.id} className="flex items-center gap-2.5 px-3 py-2 text-xs cursor-pointer hover:bg-slate-50">
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={(e) =>
                              setTargetPdfIds((prev) =>
                                e.target.checked ? [...prev, d.id] : prev.filter((x) => x !== d.id)
                              )
                            }
                          />
                          <span className="truncate">{d.filename}</span>
                          <span className="ml-auto font-mono text-slate-500">{d.invoice_number || '—'}</span>
                        </label>
                      );
                    })}
                  {pdfDocs.length < 2 && (
                    <p className="p-3 text-xs text-slate-500">Upload at least two PDF/image documents to run PDF-to-PDF comparison.</p>
                  )}
                </div>
              </div>

              <button
                type="submit"
                disabled={running || !primaryPdfId || targetPdfIds.length === 0}
                className="w-full py-2.5 px-4 bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white text-xs font-medium rounded-md inline-flex items-center justify-center gap-1.5"
              >
                <GitCompare className="h-4 w-4" />
                <span>{running ? 'Comparing...' : 'Run PDF-to-PDF Verification'}</span>
              </button>
            </form>
          ) : (
            <form onSubmit={handleRunPdfExcel} className="space-y-4">
              <h3 className="text-sm font-semibold text-slate-900">PDF & Excel Column Mapping</h3>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Processed PDF Invoice</label>
                <select
                  required
                  value={primaryPdfId}
                  onChange={(e) => setPrimaryPdfId(e.target.value)}
                  className="w-full px-3 py-2 text-xs border border-slate-300 rounded-md bg-white"
                >
                  <option value="">Choose PDF document...</option>
                  {pdfDocs.map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.filename} ({d.invoice_number || 'No Inv #'})
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Excel / CSV Ledger File</label>
                <select
                  required
                  value={excelDocId}
                  onChange={(e) => setExcelDocId(e.target.value)}
                  className="w-full px-3 py-2 text-xs border border-slate-300 rounded-md bg-white"
                >
                  <option value="">Choose spreadsheet...</option>
                  {sheetDocs.map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.filename} ({d.sheet_count} sheet)
                    </option>
                  ))}
                </select>
              </div>

              {sheetOptions.length > 0 && (
                <div className="space-y-3 pt-2 border-t border-slate-200">
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">Target Worksheet</label>
                    <select
                      value={mapping.sheet_name}
                      onChange={(e) => setMapping((prev) => ({ ...prev, sheet_name: e.target.value }))}
                      className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded bg-white"
                    >
                      {sheetOptions.map((s) => (
                        <option key={s.sheetName} value={s.sheetName}>
                          {s.sheetName}
                        </option>
                      ))}
                    </select>
                  </div>

                  {(
                    [
                      ['invoice_number', 'PDF Invoice Number ↔ Excel Column'],
                      ['supplier_name', 'PDF Supplier ↔ Excel Column'],
                      ['invoice_date', 'PDF Date ↔ Excel Column'],
                      ['subtotal', 'PDF Subtotal ↔ Excel Column'],
                      ['tax', 'PDF Tax ↔ Excel Column'],
                      ['total', 'PDF Total ↔ Excel Column'],
                      ['currency', 'PDF Currency ↔ Excel Column'],
                    ] as const
                  ).map(([fieldKey, label]) => (
                    <div key={fieldKey}>
                      <label className="block text-xs text-slate-600 mb-1">{label}</label>
                      <select
                        value={mapping[fieldKey]}
                        onChange={(e) => setMapping((prev) => ({ ...prev, [fieldKey]: e.target.value }))}
                        className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded bg-white"
                      >
                        <option value="">(Skip field)</option>
                        {currentHeaders.map((h) => (
                          <option key={h} value={h}>
                            {h}
                          </option>
                        ))}
                      </select>
                    </div>
                  ))}
                </div>
              )}

              <button
                type="submit"
                disabled={running || !primaryPdfId || !excelDocId}
                className="w-full py-2.5 px-4 bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white text-xs font-medium rounded-md inline-flex items-center justify-center gap-1.5"
              >
                <GitCompare className="h-4 w-4" />
                <span>{running ? 'Verifying...' : 'Run PDF-to-Excel Verification'}</span>
              </button>
            </form>
          )}
        </div>

        {/* Comparison Results */}
        <div className="lg:col-span-7 space-y-5">
          {activeReport ? (
            <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
              <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between gap-4">
                <div>
                  <h3 className="text-sm font-semibold text-slate-900">Comparison Report</h3>
                  <p className="text-xs text-slate-500 mt-0.5 font-mono">
                    Match Score {(activeReport.match_score * 100).toFixed(0)}% · {activeReport.mode.replace('_', ' → ').toUpperCase()}
                  </p>
                </div>
                <StatusLabel status={activeReport.status} />
              </div>
              <div className="overflow-x-auto">
                <table className="min-w-full text-xs">
                  <thead className="bg-slate-50 border-b border-slate-200">
                    <tr>
                      <th className="px-4 py-2.5 text-left font-medium text-slate-700">Field</th>
                      <th className="px-4 py-2.5 text-left font-medium text-slate-700">Primary Value</th>
                      <th className="px-4 py-2.5 text-left font-medium text-slate-700">Target Value</th>
                      <th className="px-4 py-2.5 text-right font-medium text-slate-700">Delta</th>
                      <th className="px-4 py-2.5 text-left font-medium text-slate-700">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {activeReport.results?.map((r, i) => (
                      <tr key={i} className={r.status === 'CONFLICT' ? 'bg-red-50/40' : ''}>
                        <td className="px-4 py-2.5 font-mono font-medium text-slate-900">{r.field_name}</td>
                        <td className="px-4 py-2.5 font-mono text-slate-700">{r.primary_value ?? 'null'}</td>
                        <td className="px-4 py-2.5 font-mono text-slate-700">{r.target_value ?? 'null'}</td>
                        <td className="px-4 py-2.5 text-right font-mono tabular-nums text-slate-700">
                          {r.difference_value ?? '—'}
                        </td>
                        <td className="px-4 py-2.5">
                          <StatusLabel status={r.status} />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          ) : (
            <div className="bg-white border border-slate-200 rounded-lg p-8 text-center text-xs text-slate-500">
              Select source documents on the left and run a verification to inspect field-level discrepancies.
            </div>
          )}

          {history.length > 0 && (
            <div className="bg-white border border-slate-200 rounded-lg">
              <div className="px-5 py-3 border-b border-slate-200">
                <h3 className="text-sm font-semibold text-slate-900">Recent Verification Runs</h3>
              </div>
              <div className="divide-y divide-slate-100">
                {history.slice(0, 8).map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={async () => {
                      const full = await api.getVerification(item.id);
                      setActiveReport(full);
                    }}
                    className="w-full px-5 py-3 text-left flex items-center justify-between gap-4 hover:bg-slate-50 text-xs"
                  >
                    <div className="min-w-0">
                      <p className="font-medium text-slate-900 truncate">
                        {String(item.summary?.primary_filename || 'Primary')} ↔{' '}
                        {String(item.summary?.target_filename || 'Target')}
                      </p>
                      <p className="text-slate-500 font-mono mt-0.5">
                        {item.mode.replace('_', ' → ').toUpperCase()} · Match {(item.match_score * 100).toFixed(0)}%
                      </p>
                    </div>
                    <StatusLabel status={item.status} />
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
