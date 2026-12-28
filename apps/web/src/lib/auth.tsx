"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import type { AuthOptions, AuthResponse, LoginInput, MeResponse, RegisterInput, SignupPending } from "@offsite/shared";
import { api, refreshSession, setAccessToken, setSessionLostHandler, type Session } from "./api";

export type Me = MeResponse & {
  mustChangePassword: boolean;
  /** False for someone who only signs in with Google. */
  hasPassword: boolean;
};
type Status = "loading" | "authenticated" | "anonymous";

interface AuthContextValue {
  status: Status;
  me: Me | null;
  login(input: LoginInput): Promise<Me>;
  /** Signs in, or, when this server sends mail, answers with the sign-up waiting for the mailed code. */
  register(input: RegisterInput): Promise<Me | SignupPending>;
  verifySignup(input: { id: string; code: string }): Promise<Me>;
  /** The last step of signing in with Google for the first time. */
  finishGoogle(input: { companyName?: string; password?: string }): Promise<Me>;
  logout(): Promise<void>;
  reloadMe(): Promise<Me | null>;
  /** Signs every other device out; this one carries on with a new session. */
  changePassword(input: { currentPassword: string; newPassword: string }): Promise<Me>;
  /** With the token from a mailed link; signs in. */
  resetPassword(input: { token: string; newPassword: string }): Promise<Me>;
  /** With the token from an invitation; signs in and gives the id of the company joined. */
  acceptInvitation(input: { token: string; password: string }): Promise<string>;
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

  const accept = useCallback((res: Session) => {
    setAccessToken(res.accessToken);
    const next: Me = { user: res.user, companies: res.companies, mustChangePassword: !!res.mustChangePassword, hasPassword: res.hasPassword !== false };
    setMe(next);
    setStatus("authenticated");
    return next;
  }, []);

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
    refreshSession().then((session) => {
      if (session) accept(session);
      // Nobody was signed in, so nothing is cleared: that would drop what this page is loading, like an invitation.
      else setStatus("anonymous");
    });
  }, [clear, accept]);

  const value = useMemo<AuthContextValue>(
    () => ({
      status,
      me,
      reloadMe,
      login: async (input) => accept(await api<AuthResponse>("/auth/login", { method: "POST", body: input })),
      register: async (input) => {
        const res = await api<AuthResponse | SignupPending>("/auth/register", { method: "POST", body: input });
        return "verification" in res ? res : accept(res);
      },
      verifySignup: async (input) => accept(await api<AuthResponse>("/auth/register/verify", { method: "POST", body: input })),
      finishGoogle: async (input) => accept(await api<AuthResponse>("/auth/google/finish", { method: "POST", body: input })),
      changePassword: async (input) => accept(await api<AuthResponse>("/auth/change-password", { method: "POST", body: input })),
      resetPassword: async (input) => accept(await api<AuthResponse>("/auth/reset-password", { method: "POST", body: input })),
      acceptInvitation: async (input) => {
        const res = await api<AuthResponse & { companyId: string }>("/auth/invitation/accept", { method: "POST", body: input });
        // Someone else may have been signed in here: nothing they loaded may be shown to this person. The invitation stays,
        // or the page would look the used link up again and say it can't be used.
        queryClient.removeQueries({ predicate: (q) => q.queryKey[0] !== "invitation" });
        accept(res);
        return res.companyId;
      },
      logout: async () => {
        await api("/auth/logout", { method: "POST" }).catch(() => undefined);
        clear();
      },
    }),
    [status, me, reloadMe, accept, clear, queryClient],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used inside AuthProvider");
  return ctx;
}

/** Whether this server sends mail (mailed sign-in details, or a temporary password to pass on) and offers Google. */
export function useAuthOptions() {
  return useQuery({ queryKey: ["auth-options"], queryFn: () => api<AuthOptions>("/auth/options"), staleTime: Infinity });
}
