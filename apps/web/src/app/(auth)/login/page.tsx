"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useSyncExternalStore } from "react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { loginSchema } from "@offsite/shared";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/form";
import { useAuth, useAuthOptions } from "@/lib/auth";
import { handleFormError } from "@/lib/forms";
import { ArrowRight, LockKeyhole, Mail } from "lucide-react";
import { AuthInput } from "../auth-input";
import { GoogleButton } from "../google-button";

/** Why Google sent someone back here, from the address. */
const GOOGLE_PROBLEMS: Record<string, string> = {
  cancelled: "You left Google before finishing. Try again, or sign in below.",
  unverified: "Google hasn’t confirmed that email address, so we can’t use it.",
  team: "Google sign-in is for Admins. Sign in with your email and the password from your invite.",
  failed: "Google sign-in didn’t work. Try again, or sign in below.",
};
const noChanges = () => () => undefined;
const useGoogleProblem = () =>
  useSyncExternalStore(
    noChanges,
    () => new URLSearchParams(window.location.search).get("google"),
    () => null,
  );

export default function LoginPage() {
  const { login, status, me } = useAuth();
  const options = useAuthOptions();
  const googleProblem = useGoogleProblem();
  const router = useRouter();
  const form = useForm({ resolver: zodResolver(loginSchema), defaultValues: { email: "", password: "" } });
  const { errors, isSubmitting } = form.formState;

  useEffect(() => {
    if (status === "authenticated" && me?.companies[0]) router.replace(`/c/${me.companies[0].id}/projects`);
  }, [status, me, router]);

  const onSubmit = form.handleSubmit(async (values) => {
    try {
      await login(values);
    } catch (err) {
      handleFormError(err, form.setError);
    }
  });

  return (
    <>
      <h1 className="text-3xl font-semibold tracking-tight sm:text-4xl">Welcome back</h1>
      <p className="mt-2 text-[15px] leading-6 text-muted">Sign in to your Offsite workspace.</p>
      {googleProblem && (
        <p role="alert" className="mt-4 rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800">
          {(Object.hasOwn(GOOGLE_PROBLEMS, googleProblem) && GOOGLE_PROBLEMS[googleProblem]) || GOOGLE_PROBLEMS.failed}
        </p>
      )}
      <form name="login" onSubmit={onSubmit} className="mt-8 space-y-5 [&_label]:mb-2 [&_label]:text-sm" noValidate>
        <Field label="Email address" error={errors.email?.message}>
          {(p) => <AuthInput {...p} icon={Mail} type="email" placeholder="you@company.com" autoComplete="email" {...form.register("email")} />}
        </Field>
        <Field label="Password" error={errors.password?.message}>
          {(p) => <AuthInput {...p} icon={LockKeyhole} type="password" placeholder="Enter your password" autoComplete="current-password" {...form.register("password")} />}
        </Field>
        {options.data?.email && (
          <p className="-mt-2 text-right text-sm">
            <Link href="/forgot-password" className="font-medium text-brand-700 hover:underline">
              Forgot password?
            </Link>
          </p>
        )}
        <Button type="submit" className="mt-2 h-12 w-full justify-center rounded-[10px] text-[15px] font-semibold" loading={isSubmitting}>
          Sign in {!isSubmitting && <ArrowRight className="size-[18px]" aria-hidden />}
        </Button>
      </form>
      <GoogleButton />
      <p className="mt-6 text-center text-sm text-muted">
        New to Offsite?{" "}
        <Link href="/signup" className="font-semibold text-brand-700 hover:underline">
          Create a company account
        </Link>
      </p>
    </>
  );
}
