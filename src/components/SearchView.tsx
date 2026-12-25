import React, { useState } from 'react';
import { Search } from 'lucide-react';
import { api } from '../lib/apiClient';
import type { DocumentListItem } from '../types/api';
import { StatusLabel } from './StatusLabel';

interface SearchViewProps {
  onSelectDocument: (docId: string) => void;
}

export function SearchView({ onSelectDocument }: SearchViewProps) {
  const [mode, setMode] = useState<'keyword' | 'semantic'>('keyword');
  const [semanticQuery, setSemanticQuery] = useState('');
  const [filters, setFilters] = useState({
    q: '',
    invoice_number: '',
    supplier: '',
    customer: '',
    currency: '',
    status: '',
    validation_status: '',
    date_from: '',
    date_to: '',
    amount_min: '',
    amount_max: '',
  });
  const [results, setResults] = useState<DocumentListItem[]>([]);
  const [disclaimer, setDisclaimer] = useState<string | null>(null);
  const [hasSearched, setHasSearched] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSearch = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setError(null);
    setDisclaimer(null);
    try {
      if (mode === 'keyword') {
        const res = await api.keywordSearch(filters);
        setResults(res.results);
      } else {
        const res = await api.semanticSearch(semanticQuery, {
          currency: filters.currency || undefined,
          supplier: filters.supplier || undefined,
        });
        setResults(res.results);
        setDisclaimer(res.disclaimer ?? null);
      }
      setHasSearched(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Search failed.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-bold text-slate-900">Document & Invoice Search</h2>
          <p className="text-sm text-slate-600 mt-0.5">
            Run deterministic SQL keyword filtering or natural-language semantic vector search across processed records.
          </p>
        </div>

        <div className="flex bg-slate-100 p-1 rounded-md border border-slate-200">
          <button
            type="button"
            onClick={() => setMode('keyword')}
            className={`px-3 py-1.5 text-xs font-medium rounded whitespace-nowrap ${
              mode === 'keyword' ? 'bg-white text-slate-900' : 'text-slate-600'
            }`}
          >
            Keyword & Filters
          </button>
          <button
            type="button"
            onClick={() => setMode('semantic')}
            className={`px-3 py-1.5 text-xs font-medium rounded whitespace-nowrap ${
              mode === 'semantic' ? 'bg-white text-slate-900' : 'text-slate-600'
            }`}
          >
            Semantic Search
          </button>
        </div>
      </div>

      <form onSubmit={handleSearch} className="bg-white border border-slate-200 rounded-lg p-5 space-y-4">
        {mode === 'semantic' ? (
          <div className="space-y-3">
            <label className="block text-xs font-medium text-slate-700">Natural-Language Query</label>
            <div className="flex gap-3">
              <input
                type="text"
                required
                value={semanticQuery}
                onChange={(e) => setSemanticQuery(e.target.value)}
                placeholder='e.g. "Find invoices from Horizon Cloud with laptop or hosting charges"'
                className="flex-1 px-3 py-2 text-sm border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600"
              />
              <button
                type="submit"
                disabled={loading}
                className="px-4 py-2 text-xs font-medium text-white bg-blue-600 hover:bg-blue-700 rounded-md inline-flex items-center gap-1.5 whitespace-nowrap"
              >
                <Search className="h-3.5 w-3.5" />
                <span>{loading ? 'Searching...' : 'Search Vectors'}</span>
              </button>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <input
                type="text"
                value={filters.supplier}
                onChange={(e) => setFilters((p) => ({ ...p, supplier: e.target.value }))}
                placeholder="Optional metadata filter: Supplier"
                className="px-3 py-1.5 text-xs border border-slate-300 rounded-md"
              />
              <input
                type="text"
                value={filters.currency}
                onChange={(e) => setFilters((p) => ({ ...p, currency: e.target.value }))}
                placeholder="Optional metadata filter: Currency (USD)"
                className="px-3 py-1.5 text-xs border border-slate-300 rounded-md"
              />
            </div>
          </div>
        ) : (
          <div className="space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
              <input
                type="text"
                value={filters.q}
                onChange={(e) => setFilters((p) => ({ ...p, q: e.target.value }))}
                placeholder="Full-text keyword..."
                className="px-3 py-2 text-xs border border-slate-300 rounded-md"
              />
              <input
                type="text"
                value={filters.invoice_number}
                onChange={(e) => setFilters((p) => ({ ...p, invoice_number: e.target.value }))}
                placeholder="Invoice number..."
                className="px-3 py-2 text-xs border border-slate-300 rounded-md"
              />
              <input
                type="text"
                value={filters.supplier}
                onChange={(e) => setFilters((p) => ({ ...p, supplier: e.target.value }))}
                placeholder="Supplier name..."
                className="px-3 py-2 text-xs border border-slate-300 rounded-md"
              />
              <input
                type="text"
                value={filters.customer}
                onChange={(e) => setFilters((p) => ({ ...p, customer: e.target.value }))}
                placeholder="Customer name..."
                className="px-3 py-2 text-xs border border-slate-300 rounded-md"
              />
              <input
                type="text"
                value={filters.currency}
                onChange={(e) => setFilters((p) => ({ ...p, currency: e.target.value }))}
                placeholder="Currency (e.g. USD)"
                className="px-3 py-2 text-xs border border-slate-300 rounded-md"
              />
              <select
                value={filters.validation_status}
                onChange={(e) => setFilters((p) => ({ ...p, validation_status: e.target.value }))}
                className="px-3 py-2 text-xs border border-slate-300 rounded-md bg-white"
              >
                <option value="">All Validation States</option>
                <option value="valid">Valid Only</option>
                <option value="flagged">Flagged for Review</option>
              </select>
              <input
                type="number"
                step="0.01"
                value={filters.amount_min}
                onChange={(e) => setFilters((p) => ({ ...p, amount_min: e.target.value }))}
                placeholder="Min Total Amount"
                className="px-3 py-2 text-xs border border-slate-300 rounded-md font-mono"
              />
              <input
                type="number"
                step="0.01"
                value={filters.amount_max}
                onChange={(e) => setFilters((p) => ({ ...p, amount_max: e.target.value }))}
                placeholder="Max Total Amount"
                className="px-3 py-2 text-xs border border-slate-300 rounded-md font-mono"
              />
              <input
                type="date"
                value={filters.date_from}
                onChange={(e) => setFilters((p) => ({ ...p, date_from: e.target.value }))}
                className="px-3 py-2 text-xs border border-slate-300 rounded-md font-mono"
              />
              <input
                type="date"
                value={filters.date_to}
                onChange={(e) => setFilters((p) => ({ ...p, date_to: e.target.value }))}
                className="px-3 py-2 text-xs border border-slate-300 rounded-md font-mono"
              />
            </div>

            <div className="flex justify-end">
              <button
                type="submit"
                disabled={loading}
                className="px-4 py-2 text-xs font-medium text-white bg-blue-600 hover:bg-blue-700 rounded-md inline-flex items-center gap-1.5"
              >
                <Search className="h-3.5 w-3.5" />
                <span>{loading ? 'Filtering...' : 'Run Keyword Search'}</span>
              </button>
            </div>
          </div>
        )}
      </form>

      {error && <div className="p-3 bg-red-50 border border-red-200 rounded-md text-xs text-red-700">{error}</div>}
      {disclaimer && (
        <div className="p-3 bg-slate-100 border border-slate-200 rounded-md text-xs text-slate-700">{disclaimer}</div>
      )}

      {hasSearched && (
        <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="px-5 py-3 border-b border-slate-200 text-xs font-semibold text-slate-900">
            Search Results ({results.length})
          </div>
          <div className="overflow-x-auto">
            <table className="min-w-full text-xs">
              <thead className="bg-slate-50 border-b border-slate-200">
                <tr>
                  <th className="px-4 py-2.5 text-left font-medium text-slate-700">Document</th>
                  <th className="px-4 py-2.5 text-left font-medium text-slate-700">Invoice #</th>
                  <th className="px-4 py-2.5 text-left font-medium text-slate-700">Supplier</th>
                  <th className="px-4 py-2.5 text-left font-medium text-slate-700">Date</th>
                  <th className="px-4 py-2.5 text-right font-medium text-slate-700">Total</th>
                  {mode === 'semantic' && (
                    <th className="px-4 py-2.5 text-right font-medium text-slate-700">Similarity</th>
                  )}
                  <th className="px-4 py-2.5 text-left font-medium text-slate-700">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {results.length === 0 ? (
                  <tr>
                    <td colSpan={mode === 'semantic' ? 7 : 6} className="px-4 py-8 text-center text-slate-500">
                      No matching documents found.
                    </td>
                  </tr>
                ) : (
                  results.map((r) => (
                    <tr
                      key={r.id}
                      onClick={() => onSelectDocument(r.id)}
                      className="hover:bg-slate-50 cursor-pointer"
                    >
                      <td className="px-4 py-2.5 font-medium text-blue-600">{r.filename}</td>
                      <td className="px-4 py-2.5 font-mono text-slate-700">{r.invoice_number ?? 'null'}</td>
                      <td className="px-4 py-2.5 text-slate-700">{r.supplier_name ?? 'null'}</td>
                      <td className="px-4 py-2.5 font-mono tabular-nums text-slate-600">{r.invoice_date ?? 'null'}</td>
                      <td className="px-4 py-2.5 text-right font-mono tabular-nums text-slate-900">
                        {r.total !== null ? `${r.total.toFixed(2)} ${r.currency || ''}` : 'null'}
                      </td>
                      {mode === 'semantic' && (
                        <td className="px-4 py-2.5 text-right font-mono tabular-nums text-slate-700">
                          {r.similarity_score !== undefined ? r.similarity_score.toFixed(3) : '—'}
                        </td>
                      )}
                      <td className="px-4 py-2.5">
                        <StatusLabel status={r.status} />
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
