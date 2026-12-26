import axios from "axios";

export const API_BASE =
  process.env.NEXT_PUBLIC_API_BASE_URL ||
  (typeof window !== "undefined" && window.location.port === "3100"
    ? "http://localhost:8001/api"
    : "http://localhost:8000/api");

let accessToken: string | null = null;
let refreshToken: string | null = null;

function syncFromSession() {
  if (typeof window === "undefined") return;
  if (!accessToken) {
    accessToken = window.sessionStorage.getItem("docledger_access");
  }
  if (!refreshToken) {
    refreshToken = window.sessionStorage.getItem("docledger_refresh");
  }
}

export function setTokens(access: string | null, refresh: string | null) {
  accessToken = access;
  refreshToken = refresh;
  if (typeof window !== "undefined") {
    if (access) window.sessionStorage.setItem("docledger_access", access);
    else window.sessionStorage.removeItem("docledger_access");
    if (refresh) window.sessionStorage.setItem("docledger_refresh", refresh);
    else window.sessionStorage.removeItem("docledger_refresh");
  }
}

export function getAccessToken(): string | null {
  syncFromSession();
  return accessToken;
}

export function getRefreshToken(): string | null {
  syncFromSession();
  return refreshToken;
}

export const apiClient = axios.create({
  baseURL: API_BASE,
  timeout: 45000,
});

apiClient.interceptors.request.use((config) => {
  const token = getAccessToken();
  if (token) {
    config.headers.Authorization = `Bearer ${token}`;
  }
  return config;
});

apiClient.interceptors.response.use(
  (res) => res,
  async (error) => {
    const original = error.config;
    const ref = getRefreshToken();
    if (error.response?.status === 401 && ref && original && !original._retry) {
      original._retry = true;
      try {
        const res = await axios.post(`${API_BASE}/auth/refresh/`, { refresh: ref });
        setTokens(res.data.access, res.data.refresh || ref);
        original.headers.Authorization = `Bearer ${res.data.access}`;
        return apiClient(original);
      } catch {
        setTokens(null, null);
      }
    }
    return Promise.reject(error);
  }
);
