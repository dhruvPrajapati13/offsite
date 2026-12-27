"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { registerSchema } from "@offsite/shared";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/form";
import { useAuth } from "@/lib/auth";
import { handleFormError } from "@/lib/forms";
import { ArrowRight, LockKeyhole, Mail, Building2, UserRound } from "lucide-react";
import { AuthInput } from "../auth-input";
import { GoogleButton } from "../google-button";
import { VerifyEmail } from "./verify-email";

export default function SignupPage() {
  const { register: signUp } = useAuth();
  const router = useRouter();
  /** Set while a code is on its way to the address. */
  const [verifying, setVerifying] = useState<{ id: string; email: string } | null>(null);
  const form = useForm({
    resolver: zodResolver(registerSchema),
    defaultValues: { name: "", email: "", password: "", companyName: "" },
  });
  const { errors, isSubmitting } = form.formState;

  const onSubmit = form.handleSubmit(async (values) => {
    try {
      const result = await signUp(values);
      if ("verification" in result) setVerifying(result.verification);
      else router.replace(`/c/${result.companies[0]!.id}/projects`);
    } catch (err) {
      handleFormError(err, form.setError);
    }
  });

  if (verifying) return <VerifyEmail {...verifying} onBack={() => setVerifying(null)} />;
  return (
    <>
      <h1 className="text-3xl font-semibold tracking-tight sm:text-4xl">Create your workspace</h1>
      <p className="mt-2 text-[15px] leading-6 text-muted">Set up your company, then invite your team.</p>
      <form onSubmit={onSubmit} className="mt-8 space-y-4 [&_label]:mb-2 [&_label]:text-sm" noValidate>
        <Field label="Company name" error={errors.companyName?.message}>
          {(p) => <AuthInput {...p} icon={Building2} autoComplete="organization" placeholder="e.g. Sharma Constructions" {...form.register("companyName")} />}
        </Field>
        <Field label="Your name" error={errors.name?.message}>
          {(p) => <AuthInput {...p} icon={UserRound} placeholder="Full name" autoComplete="name" {...form.register("name")} />}
        </Field>
        <Field label="Work email" error={errors.email?.message}>
          {(p) => <AuthInput {...p} icon={Mail} type="email" placeholder="you@company.com" autoComplete="email" {...form.register("email")} />}
        </Field>
        <Field label="Password" error={errors.password?.message} hint="At least 8 characters">
          {(p) => <AuthInput {...p} icon={LockKeyhole} type="password" placeholder="Create a password" autoComplete="new-password" {...form.register("password")} />}
        </Field>
        <Button type="submit" className="mt-2 h-12 w-full justify-center rounded-[10px] text-[15px] font-semibold" loading={isSubmitting}>
          Create account {!isSubmitting && <ArrowRight className="size-[18px]" aria-hidden />}
        </Button>
      </form>
      <GoogleButton />
      <p className="mt-6 text-center text-sm text-muted">
        Already have an account?{" "}
        <Link href="/login" className="font-semibold text-brand-700 hover:underline">
          Sign in
        </Link>
      </p>
    </>
  );
}
