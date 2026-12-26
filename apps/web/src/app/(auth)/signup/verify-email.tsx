"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { MailCheck } from "lucide-react";
import { toast } from "sonner";
import { api, ApiError } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/form";
import { AuthInput } from "../auth-input";

const RESEND_SECONDS = 30;

/** The second step of sign-up: the code mailed to the address. */
export function VerifyEmail({ id, email, onBack }: { id: string; email: string; onBack: () => void }) {
  const { verifySignup } = useAuth();
  const router = useRouter();
  const [code, setCode] = useState("");
  const [error, setError] = useState<string>();
  const [checking, setChecking] = useState(false);
  const [sending, setSending] = useState(false);
  const [wait, setWait] = useState(RESEND_SECONDS);

  useEffect(() => {
    if (!wait) return;
    const t = setTimeout(() => setWait(wait - 1), 1000);
    return () => clearTimeout(t);
  }, [wait]);

  function failed(err: unknown) {
    if (err instanceof ApiError && err.fieldErrors.length) return setError(err.fieldErrors[0]!.message);
    toast.error((err as Error).message);
    if (err instanceof ApiError && err.code === "SIGNUP_ENDED") onBack();
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (code.length !== 6) return setError("Enter the 6 digits from the mail");
    setChecking(true);
    try {
      const me = await verifySignup({ id, code });
      router.replace(`/c/${me.companies[0]!.id}/projects`);
    } catch (err) {
      failed(err);
      setChecking(false);
    }
  }

  async function resend() {
    setSending(true);
    try {
      await api("/auth/register/resend", { method: "POST", body: { id } });
      setCode("");
      setError(undefined);
      setWait(RESEND_SECONDS);
      toast.success("We sent a new code. The old one no longer works.");
    } catch (err) {
      failed(err);
    } finally {
      setSending(false);
    }
  }

  return (
    <>
      <h1 className="text-3xl font-semibold tracking-tight sm:text-4xl">Check your mail</h1>
      <p className="mt-2 text-[15px] leading-6 text-muted">
        We sent a 6-digit code to <strong className="font-semibold break-words text-text">{email}</strong>. It works for 15 minutes.
      </p>
      <form name="verify" onSubmit={submit} className="mt-8 space-y-4 [&_label]:mb-2 [&_label]:text-sm" noValidate>
        <Field label="Code" error={error}>
          {(p) => (
            <AuthInput
              {...p}
              icon={MailCheck}
              inputMode="numeric"
              autoComplete="one-time-code"
              autoFocus
              value={code}
              onChange={(e) => {
                setCode(e.target.value.replace(/\D/g, "").slice(0, 6));
                setError(undefined);
              }}
            />
          )}
        </Field>
        <Button type="submit" className="mt-2 h-12 w-full justify-center rounded-[10px] text-[15px] font-semibold" loading={checking}>
          Create workspace
        </Button>
      </form>
      <div className="mt-6 flex flex-wrap justify-between gap-x-4 gap-y-2 text-sm">
        <button type="button" onClick={onBack} className="font-semibold text-brand-700 hover:underline">
          Use a different email
        </button>
        <button type="button" onClick={resend} disabled={!!wait || sending} className="font-semibold text-brand-700 hover:underline disabled:font-normal disabled:text-muted disabled:no-underline">
          {wait ? `Send a new code in ${wait}s` : "Send a new code"}
        </button>
      </div>
      <p className="mt-3 text-sm text-muted">Nothing there? Look in the spam folder.</p>
    </>
  );
}
