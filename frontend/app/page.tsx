import { ArrowRight, CheckCircle2, FileCheck2, FileSearch, GitCompare, Search, ShieldCheck } from "lucide-react";
import Link from "next/link";

export default function HomePage() {
  return (
    <main className="min-h-screen bg-slate-50 text-slate-900 flex flex-col">
      {/* Strict 3-Zone Top Bar Contract */}
      <header className="sticky top-0 z-30 border-b border-slate-200/80 bg-white/85 backdrop-blur-md px-6 lg:px-10 h-16 flex items-center justify-between gap-8">
        <Link
          href="/"
          className="font-display text-lg font-bold tracking-tight text-slate-950 whitespace-nowrap shrink-0"
        >
          DocLedger AI
        </Link>

        <nav className="hidden md:flex items-center gap-7 text-sm font-medium text-slate-600">
          <Link href="/dashboard" className="hover:text-slate-950 hover:underline underline-offset-4 whitespace-nowrap shrink-0">
            Dashboard
          </Link>
          <Link href="/upload" className="hover:text-slate-950 hover:underline underline-offset-4 whitespace-nowrap shrink-0">
            Upload
          </Link>
          <Link href="/validation" className="hover:text-slate-950 hover:underline underline-offset-4 whitespace-nowrap shrink-0">
            Validation
          </Link>
          <Link href="/cross-verification" className="hover:text-slate-950 hover:underline underline-offset-4 whitespace-nowrap shrink-0">
            Cross-Verify
          </Link>
          <Link href="/search" className="hover:text-slate-950 hover:underline underline-offset-4 whitespace-nowrap shrink-0">
            Search
          </Link>
        </nav>

        <div className="shrink-0">
          <Link
            href="/login"
            className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-slate-900 rounded-lg hover:bg-slate-800 whitespace-nowrap shrink-0 shadow-xs"
          >
            <span>Sign In</span>
            <ArrowRight className="w-3.5 h-3.5 shrink-0" />
          </Link>
        </div>
      </header>

      <section className="flex-1 max-w-6xl w-full mx-auto px-6 lg:px-10 py-12 sm:py-16 lg:py-20 space-y-16">
        {/* Split Architectural Hero */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-10 lg:gap-12 items-center">
          <div className="lg:col-span-6 space-y-6">
            <div className="flex flex-wrap items-center gap-2 text-xs font-medium text-slate-500">
              <span>Next.js App Router</span>
              <span aria-hidden="true">·</span>
              <span>Django REST Framework</span>
              <span aria-hidden="true">·</span>
              <span>Celery + pgvector</span>
            </div>

            <h1 className="font-display text-3xl sm:text-4xl lg:text-[2.75rem] font-bold tracking-tight text-slate-950 text-balance leading-[1.12]">
              Financial Document Intelligence &amp; Deterministic Audit Platform
            </h1>

            <p className="text-sm sm:text-base text-slate-600 leading-relaxed max-w-[60ch]">
              Automate multi-format ingestion across PDFs, scanned invoices, and Excel/CSV ledgers with OpenCV
              preprocessing, Gemini multimodal extraction, exact Decimal arithmetic checks, and cross-document
              verification.
            </p>

            <div className="flex flex-wrap items-center gap-3 pt-1">
              <Link
                href="/dashboard"
                className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-semibold text-white bg-blue-700 rounded-lg hover:bg-blue-800 whitespace-nowrap shadow-xs"
              >
                <span>Open Workspace</span>
                <ArrowRight className="w-4 h-4 shrink-0" />
              </Link>
              <Link
                href="/login"
                className="px-5 py-2.5 text-sm font-semibold text-slate-700 bg-white border border-slate-200 rounded-lg hover:bg-slate-100 hover:border-slate-300 whitespace-nowrap shadow-xs"
              >
                Register Organization
              </Link>
            </div>
          </div>

          {/* Architectural Ledger Verification Preview */}
          <div className="lg:col-span-6">
            <div className="bg-white border border-slate-200/90 rounded-2xl shadow-sm overflow-hidden">
              <div className="px-5 py-3.5 border-b border-slate-200/80 bg-slate-50/70 flex items-center justify-between gap-3">
                <div className="flex items-center gap-2.5 min-w-0">
                  <FileSearch className="w-4 h-4 text-blue-700 shrink-0" />
                  <span className="font-mono text-xs font-semibold text-slate-800 truncate">
                    Deterministic Ledger Check
                  </span>
                </div>
                <span className="font-mono text-xs text-emerald-700 font-semibold whitespace-nowrap">
                  Decimal Precision
                </span>
              </div>

              <div className="p-5 sm:p-6 space-y-5">
                <div className="grid grid-cols-2 gap-4 text-xs">
                  <div>
                    <p className="text-slate-500">Document Pipeline</p>
                    <p className="font-medium text-slate-900 mt-0.5">PDF · Image OCR · XLSX · CSV</p>
                  </div>
                  <div>
                    <p className="text-slate-500">Isolation Queue</p>
                    <p className="font-medium text-slate-900 mt-0.5">Dead-Letter Queue + Retry</p>
                  </div>
                </div>

                <div className="border-t border-slate-200/80 pt-4 space-y-2.5 text-xs">
                  <div className="flex items-center justify-between gap-4 py-1.5">
                    <span className="text-slate-600">01. OpenCV Border Crop &amp; Deskew</span>
                    <span className="inline-flex items-center gap-1.5 font-mono font-semibold text-emerald-700 whitespace-nowrap">
                      <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                      <span>Preprocessed</span>
                    </span>
                  </div>
                  <div className="flex items-center justify-between gap-4 py-1.5 border-t border-slate-100">
                    <span className="text-slate-600">02. Line Items Sum vs. Subtotal</span>
                    <span className="inline-flex items-center gap-1.5 font-mono tabular-nums font-semibold text-slate-900 whitespace-nowrap">
                      <CheckCircle2 className="w-3.5 h-3.5 text-emerald-700 shrink-0" />
                      <span>Exact Match</span>
                    </span>
                  </div>
                  <div className="flex items-center justify-between gap-4 py-1.5 border-t border-slate-100">
                    <span className="text-slate-600">03. Subtotal + Tax vs. Invoice Total</span>
                    <span className="inline-flex items-center gap-1.5 font-mono tabular-nums font-semibold text-slate-900 whitespace-nowrap">
                      <CheckCircle2 className="w-3.5 h-3.5 text-emerald-700 shrink-0" />
                      <span>Verified</span>
                    </span>
                  </div>
                  <div className="flex items-center justify-between gap-4 py-1.5 border-t border-slate-100">
                    <span className="text-slate-600">04. PDF vs. Summary Spreadsheet</span>
                    <span className="inline-flex items-center gap-1.5 font-mono font-semibold text-blue-700 whitespace-nowrap">
                      <GitCompare className="w-3.5 h-3.5 shrink-0" />
                      <span>Cross-Verified</span>
                    </span>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>

        {/* Clean 4-Column Capability Grid */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-5 border-t border-slate-200/80 pt-12">
          <div className="bg-white border border-slate-200/80 rounded-xl p-5 shadow-[0_1px_2px_rgba(15,23,42,0.03)] space-y-3">
            <div className="w-9 h-9 rounded-lg bg-blue-50 text-blue-700 flex items-center justify-center">
              <FileCheck2 className="w-4 h-4" />
            </div>
            <h2 className="font-display text-sm font-semibold text-slate-950">Multi-Format Pipeline</h2>
            <p className="text-xs text-slate-600 leading-relaxed">
              Digital PDFs, scanned images with border-crop and deskew OCR, plus XLSX, XLS, and CSV ledgers.
            </p>
          </div>
          <div className="bg-white border border-slate-200/80 rounded-xl p-5 shadow-[0_1px_2px_rgba(15,23,42,0.03)] space-y-3">
            <div className="w-9 h-9 rounded-lg bg-blue-50 text-blue-700 flex items-center justify-center">
              <ShieldCheck className="w-4 h-4" />
            </div>
            <h2 className="font-display text-sm font-semibold text-slate-950">Decimal Math Engine</h2>
            <p className="text-xs text-slate-600 leading-relaxed">
              Separate SUBTOTAL_LINE_ITEMS_MISMATCH, TOTAL_MISMATCH, and cross or in-ledger duplicate checks.
            </p>
          </div>
          <div className="bg-white border border-slate-200/80 rounded-xl p-5 shadow-[0_1px_2px_rgba(15,23,42,0.03)] space-y-3">
            <div className="w-9 h-9 rounded-lg bg-blue-50 text-blue-700 flex items-center justify-center">
              <GitCompare className="w-4 h-4" />
            </div>
            <h2 className="font-display text-sm font-semibold text-slate-950">Cross-Verification</h2>
            <p className="text-xs text-slate-600 leading-relaxed">
              PDF-to-PDF and PDF-to-XLSX/CSV comparisons flagging explicit CROSS_DOCUMENT_MISMATCH conflicts.
            </p>
          </div>
          <div className="bg-white border border-slate-200/80 rounded-xl p-5 shadow-[0_1px_2px_rgba(15,23,42,0.03)] space-y-3">
            <div className="w-9 h-9 rounded-lg bg-blue-50 text-blue-700 flex items-center justify-center">
              <Search className="w-4 h-4" />
            </div>
            <h2 className="font-display text-sm font-semibold text-slate-950">Hybrid Search &amp; Audit</h2>
            <p className="text-xs text-slate-600 leading-relaxed">
              PostgreSQL keyword filters, pgvector semantic similarity, and immutable manual-correction audit logs.
            </p>
          </div>
        </div>
      </section>
    </main>
  );
}
