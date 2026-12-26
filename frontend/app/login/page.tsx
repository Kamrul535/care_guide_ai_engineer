"use client";

import { zodResolver } from "@hookform/resolvers/zod";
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
    <div className="min-h-screen flex items-center justify-center p-6 bg-slate-50">
      <div className="w-full max-w-md bg-white border border-slate-200 rounded-lg p-8 space-y-5">
        <div>
          <h1 className="font-display text-xl font-bold text-slate-900">DocLedger AI Workspace</h1>
          <p className="text-xs text-slate-500 mt-1">JWT authentication for your organization workspace.</p>
        </div>

        <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-md">
          <button
            type="button"
            onClick={() => {
              setMode("login");
              setError(null);
            }}
            className={`flex-1 py-1.5 text-xs font-medium rounded transition-colors ${
              mode === "login" ? "bg-white text-slate-900 shadow-sm" : "text-slate-600 hover:text-slate-900"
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
            className={`flex-1 py-1.5 text-xs font-medium rounded transition-colors ${
              mode === "register" ? "bg-white text-slate-900 shadow-sm" : "text-slate-600 hover:text-slate-900"
            }`}
          >
            Create Organization
          </button>
        </div>

        {error && <p className="text-xs text-red-700 bg-red-50 border border-red-200 p-2.5 rounded">{error}</p>}

        {mode === "login" ? (
          <form onSubmit={loginForm.handleSubmit(onLogin)} className="space-y-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Work Email</label>
              <input
                {...loginForm.register("email")}
                type="email"
                placeholder="analyst@company.com"
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
              />
              {loginForm.formState.errors.email && (
                <p className="text-xs text-red-600 mt-1">{loginForm.formState.errors.email.message}</p>
              )}
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Password</label>
              <input
                {...loginForm.register("password")}
                type="password"
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
              />
              {loginForm.formState.errors.password && (
                <p className="text-xs text-red-600 mt-1">{loginForm.formState.errors.password.message}</p>
              )}
            </div>
            <button
              type="submit"
              disabled={loginForm.formState.isSubmitting}
              className="w-full py-2.5 bg-blue-700 hover:bg-blue-800 text-white text-sm font-medium rounded-md disabled:opacity-50"
            >
              {loginForm.formState.isSubmitting ? "Signing In..." : "Sign In"}
            </button>
          </form>
        ) : (
          <form onSubmit={registerForm.handleSubmit(onRegister)} className="space-y-3.5">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Full Name</label>
              <input
                {...registerForm.register("full_name")}
                placeholder="Jane Doe"
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
              />
              {registerForm.formState.errors.full_name && (
                <p className="text-xs text-red-600 mt-1">{registerForm.formState.errors.full_name.message}</p>
              )}
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Organization Name</label>
              <input
                {...registerForm.register("organization_name")}
                placeholder="Acme Financial Ops"
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
              />
              {registerForm.formState.errors.organization_name && (
                <p className="text-xs text-red-600 mt-1">{registerForm.formState.errors.organization_name.message}</p>
              )}
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Work Email</label>
              <input
                {...registerForm.register("email")}
                type="email"
                placeholder="jane@acme.com"
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
              />
              {registerForm.formState.errors.email && (
                <p className="text-xs text-red-600 mt-1">{registerForm.formState.errors.email.message}</p>
              )}
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Password (min 8 chars)</label>
              <input
                {...registerForm.register("password")}
                type="password"
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
              />
              {registerForm.formState.errors.password && (
                <p className="text-xs text-red-600 mt-1">{registerForm.formState.errors.password.message}</p>
              )}
            </div>
            <button
              type="submit"
              disabled={registerForm.formState.isSubmitting}
              className="w-full py-2.5 bg-blue-700 hover:bg-blue-800 text-white text-sm font-medium rounded-md disabled:opacity-50"
            >
              {registerForm.formState.isSubmitting ? "Creating Organization..." : "Create Account"}
            </button>
          </form>
        )}
      </div>
    </div>
  );
}
