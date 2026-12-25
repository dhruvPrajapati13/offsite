"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useSyncExternalStore } from "react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { LockKeyhole } from "lucide-react";
import { z } from "zod";
import { resetPasswordSchema } from "@offsite/shared";
import { useAuth, useAuthOptions } from "@/lib/auth";
import { handleFormError } from "@/lib/forms";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/form";
import { AuthInput } from "../auth-input";

const schema = resetPasswordSchema
  .pick({ newPassword: true })
  .extend({ confirm: z.string() })
  .refine((v) => v.newPassword === v.confirm, { message: "Passwords don't match", path: ["confirm"] });

/** The token is after the # in the mailed link, so it never reaches a server log. */
const useToken = () =>
  useSyncExternalStore(
    (changed) => {
      window.addEventListener("hashchange", changed);
      return () => window.removeEventListener("hashchange", changed);
    },
    () => window.location.hash.slice(1),
    () => null,
  );

export default function ResetPasswordPage() {
  const token = useToken();
  const { resetPassword } = useAuth();
  const options = useAuthOptions();
  const router = useRouter();
  const form = useForm({ resolver: zodResolver(schema), defaultValues: { newPassword: "", confirm: "" } });
  const { errors, isSubmitting } = form.formState;
  const onSubmit = form.handleSubmit(async ({ newPassword }) => {
    try {
      const me = await resetPassword({ token: token!, newPassword });
      router.replace(me.companies[0] ? `/c/${me.companies[0].id}/projects` : "/");
    } catch (err) {
      handleFormError(err, form.setError);
    }
  });

  if (token === "") {
    return (
      <>
        <h1 className="text-3xl font-semibold tracking-tight">This link is incomplete</h1>
        <p className="mt-3 text-[15px] leading-6 text-muted">
          Open the link from the mail again, or{" "}
          <Link href={options.data?.email ? "/forgot-password" : "/login"} className="font-semibold text-brand-700 hover:underline">
            {options.data?.email ? "ask for a new one" : "sign in"}
          </Link>
          .
        </p>
      </>
    );
  }
  return (
    <>
      <h1 className="text-3xl font-semibold tracking-tight sm:text-4xl">Choose a password</h1>
      <p className="mt-2 text-[15px] leading-6 text-muted">You&apos;ll be signed in, and signed out on your other devices.</p>
      <form onSubmit={onSubmit} className="mt-8 space-y-5 [&_label]:mb-2 [&_label]:text-sm" noValidate>
        <Field label="New password" error={errors.newPassword?.message}>
          {(p) => <AuthInput {...p} icon={LockKeyhole} type="password" placeholder="At least 8 characters" autoComplete="new-password" {...form.register("newPassword")} />}
        </Field>
        <Field label="New password again" error={errors.confirm?.message}>
          {(p) => <AuthInput {...p} icon={LockKeyhole} type="password" autoComplete="new-password" {...form.register("confirm")} />}
        </Field>
        <Button type="submit" className="h-12 w-full justify-center rounded-[10px] text-[15px] font-semibold" loading={isSubmitting} disabled={token === null}>
          Save and sign in
        </Button>
      </form>
    </>
  );
}
