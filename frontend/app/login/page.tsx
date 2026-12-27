"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { ArrowLeft, CheckCircle2, FileSearch } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { useForm } from "react-hook-form";
import { loginSchema, registerSchema, type LoginValues, type RegisterValues } from "@/schemas/invoice";
import { apiClient, setTokens } from "@/services/api";

function extractApiError(err: unknown, fallback: string): string {
  const data = (err as { response?: { data?: unknown } })?.response?.data;
  if (!data) return fallback;
  if (typeof data === "object" && data !== null) {
    const record = data as Record<string, unknown>;
    if (typeof record.detail === "string") return record.detail;
    const msgs = Object.entries(record)
      .map(([k, v]) => `${k}: ${Array.isArray(v) ? v.join(", ") : String(v)}`)
      .filter(Boolean);
    if (msgs.length > 0) return msgs.join(" | ");
  }
  return fallback;
}

export default function LoginPage() {
  const router = useRouter();
  const [mode, setMode] = useState<"login" | "register">("login");
  const [error, setError] = useState<string | null>(null);

  const loginForm = useForm<LoginValues>({ resolver: zodResolver(loginSchema) });
  const registerForm = useForm<RegisterValues>({ resolver: zodResolver(registerSchema) });

  const onLogin = async (values: LoginValues) => {
    setError(null);
    try {
      const res = await apiClient.post("/auth/login/", values);
      setTokens(res.data.access, res.data.refresh);
      router.push("/dashboard");
    } catch (err: unknown) {
      setError(extractApiError(err, "Invalid email or password, or Django backend unavailable."));
    }
  };

  const onRegister = async (values: RegisterValues) => {
    setError(null);
    try {
      const res = await apiClient.post("/auth/register/", values);
      setTokens(res.data.access, res.data.refresh);
      router.push("/dashboard");
    } catch (err: unknown) {
      setError(extractApiError(err, "Registration failed. Verify fields and ensure Django backend is running."));
    }
  };

  return (
    <div className="min-h-screen grid grid-cols-1 lg:grid-cols-12 bg-slate-50">
      {/* Left Architectural Brand Panel */}
      <div className="hidden lg:flex lg:col-span-5 bg-slate-950 text-white p-10 xl:p-14 flex-col justify-between">
        <div>
          <Link
            href="/"
            className="inline-flex items-center gap-2.5 font-display text-lg font-bold tracking-tight text-white"
          >
            <span className="w-8 h-8 rounded-lg bg-blue-600 text-white flex items-center justify-center">
              <FileSearch className="w-4 h-4" />
            </span>
            <span>DocLedger AI</span>
          </Link>
        </div>

        <div className="space-y-6 max-w-md">
          <h2 className="font-display text-3xl font-bold tracking-tight leading-[1.18] text-balance">
            Audit-grade financial extraction for high-volume operations.
          </h2>
          <p className="text-sm text-slate-300 leading-relaxed">
            Multi-tenant JWT isolation, asynchronous Celery OCR pipelines, deterministic Decimal verification, and
            immutable field-level audit logs.
          </p>
          <div className="space-y-3 pt-2 text-xs text-slate-200">
            <div className="flex items-center gap-2.5">
              <CheckCircle2 className="w-4 h-4 text-blue-400 shrink-0" />
              <span>PDF, Image OCR, XLSX, XLS &amp; CSV ingestion</span>
            </div>
            <div className="flex items-center gap-2.5">
              <CheckCircle2 className="w-4 h-4 text-blue-400 shrink-0" />
              <span>Dead-letter queue isolation for corrupted payloads</span>
            </div>
            <div className="flex items-center gap-2.5">
              <CheckCircle2 className="w-4 h-4 text-blue-400 shrink-0" />
              <span>Cross-document &amp; pgvector hybrid semantic retrieval</span>
            </div>
          </div>
        </div>

        <p className="text-xs text-slate-400">Organization Workspace · Role-Based Access Control</p>
      </div>

      {/* Right Authentication Form Surface */}
      <div className="lg:col-span-7 flex flex-col justify-center items-center p-5 sm:p-8 lg:p-12">
        <div className="w-full max-w-md space-y-6">
          <div>
            <Link
              href="/"
              className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-600 hover:text-slate-950"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              <span>Back to Overview</span>
            </Link>
          </div>

          <div className="bg-white border border-slate-200/90 rounded-2xl shadow-sm p-6 sm:p-8 space-y-6">
            <div className="space-y-1.5">
              <h1 className="font-display text-2xl font-bold tracking-tight text-slate-950">
                DocLedger AI Workspace
              </h1>
              <p className="text-xs text-slate-500">JWT authentication for your organization workspace.</p>
            </div>

            <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
              <button
                type="button"
                onClick={() => {
                  setMode("login");
                  setError(null);
                }}
                className={`flex-1 py-2 text-xs font-semibold rounded-md whitespace-nowrap cursor-pointer ${
                  mode === "login" ? "bg-white text-slate-950 shadow-xs" : "text-slate-600 hover:text-slate-900"
                }`}
              >
                Sign In
              </button>
              <button
                type="button"
                onClick={() => {
                  setMode("register");
                  setError(null);
                }}
                className={`flex-1 py-2 text-xs font-semibold rounded-md whitespace-nowrap cursor-pointer ${
                  mode === "register" ? "bg-white text-slate-950 shadow-xs" : "text-slate-600 hover:text-slate-900"
                }`}
              >
                Create Organization
              </button>
            </div>

            {error && (
              <p className="text-xs text-red-700 bg-red-50 border border-red-200/80 p-3.5 rounded-lg break-words">
                {error}
              </p>
            )}

            {mode === "login" ? (
              <form onSubmit={loginForm.handleSubmit(onLogin)} className="space-y-4">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1.5">Work Email</label>
                  <input
                    {...loginForm.register("email")}
                    type="email"
                    placeholder="analyst@company.com"
                    className="w-full h-10 px-3.5 text-sm border border-slate-200 rounded-lg bg-white hover:border-slate-300"
                  />
                  {loginForm.formState.errors.email && (
                    <p className="text-xs text-red-600 mt-1">{loginForm.formState.errors.email.message}</p>
                  )}
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1.5">Password</label>
                  <input
                    {...loginForm.register("password")}
                    type="password"
                    className="w-full h-10 px-3.5 text-sm border border-slate-200 rounded-lg bg-white hover:border-slate-300"
                  />
                  {loginForm.formState.errors.password && (
                    <p className="text-xs text-red-600 mt-1">{loginForm.formState.errors.password.message}</p>
                  )}
                </div>
                <button
                  type="submit"
                  disabled={loginForm.formState.isSubmitting}
                  className="w-full h-10 bg-blue-700 hover:bg-blue-800 text-white text-sm font-semibold rounded-lg disabled:opacity-50 whitespace-nowrap cursor-pointer shadow-xs"
                >
                  {loginForm.formState.isSubmitting ? "Signing In..." : "Sign In"}
                </button>
              </form>
            ) : (
              <form onSubmit={registerForm.handleSubmit(onRegister)} className="space-y-4">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1.5">Full Name</label>
                  <input
                    {...registerForm.register("full_name")}
                    placeholder="Jane Doe"
                    className="w-full h-10 px-3.5 text-sm border border-slate-200 rounded-lg bg-white hover:border-slate-300"
                  />
                  {registerForm.formState.errors.full_name && (
                    <p className="text-xs text-red-600 mt-1">{registerForm.formState.errors.full_name.message}</p>
                  )}
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1.5">Organization Name</label>
                  <input
                    {...registerForm.register("organization_name")}
                    placeholder="Acme Financial Ops"
                    className="w-full h-10 px-3.5 text-sm border border-slate-200 rounded-lg bg-white hover:border-slate-300"
                  />
                  {registerForm.formState.errors.organization_name && (
                    <p className="text-xs text-red-600 mt-1">
                      {registerForm.formState.errors.organization_name.message}
                    </p>
                  )}
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1.5">Work Email</label>
                  <input
                    {...registerForm.register("email")}
                    type="email"
                    placeholder="jane@acme.com"
                    className="w-full h-10 px-3.5 text-sm border border-slate-200 rounded-lg bg-white hover:border-slate-300"
                  />
                  {registerForm.formState.errors.email && (
                    <p className="text-xs text-red-600 mt-1">{registerForm.formState.errors.email.message}</p>
                  )}
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1.5">Password (min 8 chars)</label>
                  <input
                    {...registerForm.register("password")}
                    type="password"
                    className="w-full h-10 px-3.5 text-sm border border-slate-200 rounded-lg bg-white hover:border-slate-300"
                  />
                  {registerForm.formState.errors.password && (
                    <p className="text-xs text-red-600 mt-1">{registerForm.formState.errors.password.message}</p>
                  )}
                </div>
                <button
                  type="submit"
                  disabled={registerForm.formState.isSubmitting}
                  className="w-full h-10 bg-blue-700 hover:bg-blue-800 text-white text-sm font-semibold rounded-lg disabled:opacity-50 whitespace-nowrap cursor-pointer shadow-xs"
                >
                  {registerForm.formState.isSubmitting ? "Creating Organization..." : "Create Account"}
                </button>
              </form>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
