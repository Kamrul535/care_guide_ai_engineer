import Link from "next/link";

export default function HomePage() {
  return (
    <main className="min-h-screen flex items-center justify-center p-8">
      <div className="max-w-lg w-full bg-white border border-slate-200 rounded-lg p-8 space-y-4">
        <h1 className="text-2xl font-bold text-slate-900">DocLedger AI</h1>
        <p className="text-sm text-slate-600">
          Next.js App Router frontend connected to the Django REST Framework + Celery + PostgreSQL/pgvector backend.
        </p>
        <div className="flex gap-3 pt-2">
          <Link href="/login" className="px-4 py-2 text-xs font-medium text-white bg-blue-600 rounded-md hover:bg-blue-700">
            Sign In
          </Link>
          <Link href="/dashboard" className="px-4 py-2 text-xs font-medium text-slate-700 bg-slate-100 rounded-md hover:bg-slate-200">
            Dashboard
          </Link>
        </div>
      </div>
    </main>
  );
}
