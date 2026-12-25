"use client";

import { useQuery } from "@tanstack/react-query";
import { AppShell } from "@/components/AppShell";
import { apiClient } from "@/services/api";

export default function SettingsPage() {
  const { data } = useQuery({
    queryKey: ["auth-me"],
    queryFn: async () => (await apiClient.get("/auth/me/")).data,
  });

  return (
    <AppShell>
      <h1 className="text-xl font-bold text-slate-900 mb-4">Organization Settings</h1>
      <pre className="bg-white border border-slate-200 rounded-lg p-5 text-xs font-mono">
        {JSON.stringify(data, null, 2)}
      </pre>
    </AppShell>
  );
}
