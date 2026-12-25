"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { useForm } from "react-hook-form";
import { z } from "zod";
import { loginSchema } from "@/schemas/invoice";
import { apiClient, setTokens } from "@/services/api";

type LoginForm = z.infer<typeof loginSchema>;

export default function LoginPage() {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<LoginForm>({ resolver: zodResolver(loginSchema) });

  const onSubmit = async (values: LoginForm) => {
    setError(null);
    try {
      const res = await apiClient.post("/auth/login/", values);
      setTokens(res.data.access, res.data.refresh);
      router.push("/dashboard");
    } catch {
      setError("Invalid email or password.");
    }
  };

  return (
    <div className="min-h-screen flex items-center justify-center p-6">
      <form onSubmit={handleSubmit(onSubmit)} className="w-full max-w-md bg-white border border-slate-200 rounded-lg p-8 space-y-4">
        <h1 className="text-xl font-bold text-slate-900">Sign In to DocLedger AI</h1>
        {error && <p className="text-xs text-red-700 bg-red-50 border border-red-200 p-2.5 rounded">{error}</p>}
        <div>
          <label className="block text-xs font-medium text-slate-700 mb-1">Email</label>
          <input {...register("email")} type="email" className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md" />
          {errors.email && <p className="text-xs text-red-600 mt-1">{errors.email.message}</p>}
        </div>
        <div>
          <label className="block text-xs font-medium text-slate-700 mb-1">Password</label>
          <input {...register("password")} type="password" className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md" />
          {errors.password && <p className="text-xs text-red-600 mt-1">{errors.password.message}</p>}
        </div>
        <button
          type="submit"
          disabled={isSubmitting}
          className="w-full py-2.5 bg-blue-600 hover:bg-blue-700 text-white text-sm font-medium rounded-md"
        >
          {isSubmitting ? "Signing In..." : "Sign In"}
        </button>
      </form>
    </div>
  );
}
