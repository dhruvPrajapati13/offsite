"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import type { AuthResponse, LoginInput, MeResponse, RegisterInput } from "@offsite/shared";
import { api, refreshSession, setAccessToken, setSessionLostHandler } from "./api";

export type Me = MeResponse & { mustChangePassword: boolean };
type Status = "loading" | "authenticated" | "anonymous";

interface AuthContextValue {
  status: Status;
  me: Me | null;
  login(input: LoginInput): Promise<Me>;
  register(input: RegisterInput): Promise<Me>;
  logout(): Promise<void>;
  reloadMe(): Promise<Me | null>;
  /** Signs every other device out; this one carries on with a new session. */
  changePassword(input: { currentPassword: string; newPassword: string }): Promise<Me>;
  /** With the token from a mailed link; signs in. */
  resetPassword(input: { token: string; newPassword: string }): Promise<Me>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [status, setStatus] = useState<Status>("loading");
  const [me, setMe] = useState<Me | null>(null);
  const queryClient = useQueryClient();

  const clear = useCallback(() => {
    setAccessToken(null);
    setMe(null);
    setStatus("anonymous");
    queryClient.clear();
  }, [queryClient]);

  const reloadMe = useCallback(async () => {
    try {
      const data = await api<Me>("/auth/me");
      setMe(data);
      setStatus("authenticated");
      return data;
    } catch {
      clear();
      return null;
    }
  }, [clear]);

  useEffect(() => {
    setSessionLostHandler(clear);
    refreshSession().then((ok) => {
      if (ok) void reloadMe();
      else clear();
    });
  }, [clear, reloadMe]);

  const accept = useCallback((res: AuthResponse & { mustChangePassword?: boolean }) => {
    setAccessToken(res.accessToken);
    const next: Me = { user: res.user, companies: res.companies, mustChangePassword: !!res.mustChangePassword };
    setMe(next);
    setStatus("authenticated");
    return next;
  }, []);

  const value = useMemo<AuthContextValue>(
    () => ({
      status,
      me,
      reloadMe,
      login: async (input) => accept(await api<AuthResponse>("/auth/login", { method: "POST", body: input })),
      register: async (input) => accept(await api<AuthResponse>("/auth/register", { method: "POST", body: input })),
      changePassword: async (input) => accept(await api<AuthResponse>("/auth/change-password", { method: "POST", body: input })),
      resetPassword: async (input) => accept(await api<AuthResponse>("/auth/reset-password", { method: "POST", body: input })),
      logout: async () => {
        await api("/auth/logout", { method: "POST" }).catch(() => undefined);
        clear();
      },
    }),
    [status, me, reloadMe, accept, clear],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used inside AuthProvider");
  return ctx;
}

/** Whether this server sends mail: decides between mailed links and temporary passwords. */
export function useAuthOptions() {
  return useQuery({ queryKey: ["auth-options"], queryFn: () => api<{ email: boolean }>("/auth/options"), staleTime: Infinity });
}
