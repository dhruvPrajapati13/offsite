"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Building2, LockKeyhole } from "lucide-react";
import { toast } from "sonner";
import type { GooglePending } from "@offsite/shared";
import { api, ApiError } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/form";
import { Spinner } from "@/components/ui/misc";
import { AuthInput } from "../auth-input";

/** After Google, the first time: name the company, or connect the account that already has this email. */
export default function GooglePage() {
  const pending = useQuery({
    queryKey: ["google-pending"],
    queryFn: () => api<GooglePending>("/auth/google/pending"),
    retry: false,
    staleTime: Infinity,
    gcTime: 0,
  });
  if (pending.error) {
    return (
      <>
        <h1 className="text-3xl font-semibold tracking-tight">Let&apos;s try that again</h1>
        <p className="mt-3 text-[15px] leading-6 text-muted">
          {pending.error.message}{" "}
          <Link href="/login" className="font-semibold text-brand-700 hover:underline">
            Go to sign in
          </Link>
        </p>
      </>
    );
  }
  if (!pending.data) return <Spinner label="Finishing sign-in" />;
  return <FinishForm person={pending.data} />;
}

function FinishForm({ person }: { person: GooglePending }) {
  const { finishGoogle } = useAuth();
  const router = useRouter();
  const [value, setValue] = useState("");
  const [error, setError] = useState<string>();
  const [saving, setSaving] = useState(false);
  const isNew = person.step === "company";

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (isNew ? value.trim().length < 2 : !value) return setError(isNew ? "Enter your company name" : "Enter your password");
    setSaving(true);
    try {
      const me = await finishGoogle(isNew ? { companyName: value } : { password: value });
      router.replace(`/c/${me.companies[0]!.id}/projects`);
    } catch (err) {
      if (err instanceof ApiError && err.fieldErrors.length) setError(err.fieldErrors[0]!.message);
      else toast.error((err as Error).message);
      setSaving(false);
    }
  }

  const field = {
    value,
    onChange: (e: React.ChangeEvent<HTMLInputElement>) => {
      setValue(e.target.value);
      setError(undefined);
    },
  };
  return (
    <>
      <h1 className="text-3xl font-semibold tracking-tight sm:text-4xl">{isNew ? "Name your company" : "Connect Google"}</h1>
      <p className="mt-2 text-[15px] leading-6 text-muted">
        {isNew ? "You’re signing up as " : "You already have an Offsite account for "}
        <strong className="font-semibold break-words text-text">{person.email}</strong>.{!isNew && " Enter its password once. After this, Google signs you in."}
      </p>
      {person.invitedTo.length > 0 && (
        <p className="mt-4 rounded-lg bg-surface px-3 py-2 text-sm text-text-2">
          {person.invitedTo.join(" and ")} invited you. To join them, sign in with the details in the invite mail instead. Continue here only to start a company of your own.
        </p>
      )}
      <form name="google" onSubmit={submit} className="mt-8 space-y-5 [&_label]:mb-2 [&_label]:text-sm" noValidate>
        {isNew ? (
          <Field label="Company name" error={error}>
            {(p) => <AuthInput {...p} {...field} icon={Building2} autoComplete="organization" placeholder="e.g. Sharma Constructions" />}
          </Field>
        ) : (
          <>
            <input type="email" name="email" autoComplete="username" value={person.email} readOnly hidden />
            <Field label="Password" error={error}>
              {(p) => <AuthInput {...p} {...field} icon={LockKeyhole} type="password" autoComplete="current-password" />}
            </Field>
          </>
        )}
        <Button type="submit" className="h-12 w-full justify-center rounded-[10px] text-[15px] font-semibold" loading={saving}>
          {isNew ? "Create workspace" : "Connect and sign in"}
        </Button>
      </form>
      <p className="mt-6 flex flex-wrap justify-between gap-x-4 gap-y-2 text-sm font-semibold text-brand-700">
        <a href="/api/auth/google" className="hover:underline">
          Use a different Google account
        </a>
        {!isNew && (
          <Link href="/forgot-password" className="hover:underline">
            Forgot password?
          </Link>
        )}
      </p>
    </>
  );
}
