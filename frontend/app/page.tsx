import { ArrowRight, FileCheck2, GitCompare, Search, ShieldCheck } from "lucide-react";
import Link from "next/link";

export default function HomePage() {
  return (
    <main className="min-h-screen bg-slate-50 text-slate-900 flex flex-col">
      <header className="border-b border-slate-200 bg-white px-8 py-4 flex items-center justify-between gap-8">
        <span className="font-display text-lg font-bold tracking-tight text-slate-900 whitespace-nowrap shrink-0">
          DocLedger AI
        </span>
        <nav className="hidden md:flex items-center gap-6 text-sm font-medium text-slate-600">
          <Link href="/dashboard" className="hover:text-slate-900 whitespace-nowrap shrink-0">
            Dashboard
          </Link>
          <Link href="/upload" className="hover:text-slate-900 whitespace-nowrap shrink-0">
            Upload
          </Link>
          <Link href="/validation" className="hover:text-slate-900 whitespace-nowrap shrink-0">
            Validation
          </Link>
          <Link href="/cross-verification" className="hover:text-slate-900 whitespace-nowrap shrink-0">
            Cross-Verify
          </Link>
          <Link href="/search" className="hover:text-slate-900 whitespace-nowrap shrink-0">
            Search
          </Link>
        </nav>
        <div className="shrink-0">
          <Link
            href="/login"
            className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium text-white bg-blue-700 rounded-md hover:bg-blue-800 whitespace-nowrap"
          >
            <span>Sign In</span>
            <ArrowRight className="w-3.5 h-3.5" />
          </Link>
        </div>
      </header>

      <section className="flex-1 max-w-5xl w-full mx-auto px-8 py-16 space-y-12">
        <div className="max-w-2xl space-y-4">
          <h1 className="font-display text-4xl font-bold tracking-tight text-slate-900 text-balance">
            Financial Document Intelligence &amp; Deterministic Audit Platform
          </h1>
          <p className="text-base text-slate-600 leading-relaxed">
            Built with Next.js App Router and Django REST Framework + Celery + PostgreSQL/pgvector. Automate multi-format ingestion, OpenCV OCR preprocessing, Gemini structured extraction, Decimal math checks, and cross-document verification.
          </p>
          <div className="flex items-center gap-3 pt-2">
            <Link
              href="/dashboard"
              className="px-5 py-2.5 text-sm font-medium text-white bg-blue-700 rounded-md hover:bg-blue-800 whitespace-nowrap"
            >
              Open Workspace
            </Link>
            <Link
              href="/login"
              className="px-5 py-2.5 text-sm font-medium text-slate-700 bg-white border border-slate-200 rounded-md hover:bg-slate-100 whitespace-nowrap"
            >
              Register Organization
            </Link>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4 border-t border-slate-200 pt-8">
          <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-2">
            <FileCheck2 className="w-5 h-5 text-blue-700" />
            <h2 className="text-sm font-semibold text-slate-900">Multi-Format Pipeline</h2>
            <p className="text-xs text-slate-600 leading-relaxed">
              Digital PDFs, scanned images with border-crop &amp; deskew OCR, plus XLSX, XLS, and CSV ledgers.
            </p>
          </div>
          <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-2">
            <ShieldCheck className="w-5 h-5 text-blue-700" />
            <h2 className="text-sm font-semibold text-slate-900">Decimal Math Engine</h2>
            <p className="text-xs text-slate-600 leading-relaxed">
              Separate SUBTOTAL_LINE_ITEMS_MISMATCH, TOTAL_MISMATCH, and cross/in-ledger duplicate checks.
            </p>
          </div>
          <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-2">
            <GitCompare className="w-5 h-5 text-blue-700" />
            <h2 className="text-sm font-semibold text-slate-900">Cross-Verification</h2>
            <p className="text-xs text-slate-600 leading-relaxed">
              PDF-to-PDF and PDF-to-XLSX/CSV comparisons flagging explicit CROSS_DOCUMENT_MISMATCH conflicts.
            </p>
          </div>
          <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-2">
            <Search className="w-5 h-5 text-blue-700" />
            <h2 className="text-sm font-semibold text-slate-900">Hybrid Search &amp; Audit</h2>
            <p className="text-xs text-slate-600 leading-relaxed">
              PostgreSQL keyword filters, pgvector semantic similarity, and immutable manual-correction audit logs.
            </p>
          </div>
        </div>
      </section>
    </main>
  );
}
