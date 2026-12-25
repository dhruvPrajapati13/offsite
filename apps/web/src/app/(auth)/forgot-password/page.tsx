"use client";

import Link from "next/link";
import { useState } from "react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { Mail } from "lucide-react";
import { forgotPasswordSchema } from "@offsite/shared";
import { api } from "@/lib/api";
import { handleFormError } from "@/lib/forms";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/form";
import { AuthInput } from "../auth-input";

export default function ForgotPasswordPage() {
  const [sentTo, setSentTo] = useState<string | null>(null);
  const form = useForm({ resolver: zodResolver(forgotPasswordSchema), defaultValues: { email: "" } });
  const { errors, isSubmitting } = form.formState;
  const onSubmit = form.handleSubmit(async (values) => {
    try {
      await api("/auth/forgot-password", { method: "POST", body: values });
      setSentTo(values.email);
    } catch (err) {
      handleFormError(err, form.setError);
    }
  });

  return (
    <>
      <h1 className="text-3xl font-semibold tracking-tight sm:text-4xl">{sentTo ? "Check your mail" : "Forgot your password?"}</h1>
      {sentTo ? (
        <p className="mt-3 text-[15px] leading-6 text-muted">
          If <strong className="text-text">{sentTo}</strong> has an Offsite account, a link to choose a new password is on its way. It works for 2 hours.
        </p>
      ) : (
        <>
          <p className="mt-2 text-[15px] leading-6 text-muted">Enter your email address and we&apos;ll send you a link to choose a new one.</p>
          <form onSubmit={onSubmit} className="mt-8 space-y-5 [&_label]:mb-2 [&_label]:text-sm" noValidate>
            <Field label="Email address" error={errors.email?.message}>
              {(p) => <AuthInput {...p} icon={Mail} type="email" placeholder="you@company.com" autoComplete="email" {...form.register("email")} />}
            </Field>
            <Button type="submit" className="h-12 w-full justify-center rounded-[10px] text-[15px] font-semibold" loading={isSubmitting}>
              Send link
            </Button>
          </form>
        </>
      )}
      <p className="mt-6 text-center text-sm">
        <Link href="/login" className="font-semibold text-brand-700 hover:underline">
          Back to sign in
        </Link>
      </p>
    </>
  );
}
