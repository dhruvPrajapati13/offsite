"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { registerSchema } from "@offsite/shared";
import { Button } from "@/components/ui/button";
import { Field, Input } from "@/components/ui/form";
import { useAuth } from "@/lib/auth";
import { handleFormError } from "@/lib/forms";
import { Logo } from "@/components/layout/logo";

export default function SignupPage() {
  const { register: signUp } = useAuth();
  const router = useRouter();
  const form = useForm({
    resolver: zodResolver(registerSchema),
    defaultValues: { name: "", email: "", password: "", companyName: "" },
  });
  const { errors, isSubmitting } = form.formState;

  const onSubmit = form.handleSubmit(async (values) => {
    try {
      const me = await signUp(values);
      router.replace(`/c/${me.companies[0]!.id}/projects`);
    } catch (err) {
      handleFormError(err, form.setError);
    }
  });

  return (
    <>
      <Logo className="mb-8 lg:hidden" />
      <h1 className="text-2xl font-semibold tracking-tight">Create your company account</h1>
      <p className="mt-1 text-sm text-muted">You&apos;ll be the Admin and can invite your team next.</p>
      <form onSubmit={onSubmit} className="mt-8 space-y-4" noValidate>
        <Field label="Company name" error={errors.companyName?.message}>
          {(p) => <Input {...p} autoComplete="organization" placeholder="e.g. Sharma Constructions" {...form.register("companyName")} />}
        </Field>
        <Field label="Your name" error={errors.name?.message}>
          {(p) => <Input {...p} autoComplete="name" {...form.register("name")} />}
        </Field>
        <Field label="Work email" error={errors.email?.message}>
          {(p) => <Input {...p} type="email" autoComplete="email" {...form.register("email")} />}
        </Field>
        <Field label="Password" error={errors.password?.message} hint="At least 8 characters">
          {(p) => <Input {...p} type="password" autoComplete="new-password" {...form.register("password")} />}
        </Field>
        <Button type="submit" className="w-full justify-center" loading={isSubmitting}>
          Create account
        </Button>
      </form>
      <p className="mt-6 text-center text-sm text-muted">
        Already have an account?{" "}
        <Link href="/login" className="font-medium text-brand-600 hover:underline">
          Sign in
        </Link>
      </p>
    </>
  );
}
