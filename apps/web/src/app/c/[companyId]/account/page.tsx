"use client";

import { useState } from "react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { toast } from "sonner";
import { z } from "zod";
import { changePasswordSchema } from "@offsite/shared";
import { api } from "@/lib/api";
import { useAuth, useAuthOptions } from "@/lib/auth";
import { handleFormError } from "@/lib/forms";
import { Button } from "@/components/ui/button";
import { Field, Input } from "@/components/ui/form";
import { Card, PageHeader } from "@/components/ui/misc";

const schema = changePasswordSchema
  .extend({ confirm: z.string() })
  .refine((v) => v.newPassword === v.confirm, { message: "Passwords don't match", path: ["confirm"] });

export default function AccountPage() {
  const { me, changePassword } = useAuth();
  const form = useForm({ resolver: zodResolver(schema), defaultValues: { currentPassword: "", newPassword: "", confirm: "" } });
  const { errors, isSubmitting } = form.formState;

  const onSubmit = form.handleSubmit(async ({ currentPassword, newPassword }) => {
    try {
      await changePassword({ currentPassword, newPassword });
      toast.success("Password changed. Other devices have been signed out");
      form.reset();
    } catch (err) {
      handleFormError(err, form.setError);
    }
  });

  if (me && !me.hasPassword) return <AddPassword email={me.user.email} />;
  return (
    <div className="max-w-lg">
      <PageHeader title="Change password" description={me?.user.email} />
      {me?.mustChangePassword && (
        <div className="mb-4 rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800">
          You signed in with a temporary password. Choose your own password to continue.
        </div>
      )}
      <Card className="p-6">
        <form onSubmit={onSubmit} className="space-y-4" noValidate>
          <Field label={me?.mustChangePassword ? "Temporary password" : "Current password"} error={errors.currentPassword?.message}>
            {(p) => <Input {...p} type="password" autoComplete="current-password" {...form.register("currentPassword")} />}
          </Field>
          <Field label="New password" error={errors.newPassword?.message} hint="At least 8 characters">
            {(p) => <Input {...p} type="password" autoComplete="new-password" {...form.register("newPassword")} />}
          </Field>
          <Field label="Confirm new password" error={errors.confirm?.message}>
            {(p) => <Input {...p} type="password" autoComplete="new-password" {...form.register("confirm")} />}
          </Field>
          <Button type="submit" loading={isSubmitting}>
            Update password
          </Button>
        </form>
      </Card>
    </div>
  );
}

/** Someone who only signs in with Google. A mailed link adds a password, so an unlocked phone isn't enough to set one. */
function AddPassword({ email }: { email: string }) {
  const options = useAuthOptions();
  const [sending, setSending] = useState(false);

  async function send() {
    setSending(true);
    try {
      await api("/auth/forgot-password", { method: "POST", body: { email } });
      toast.success(`Sent a link to ${email}`);
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setSending(false);
    }
  }

  return (
    <div className="max-w-lg">
      <PageHeader title="Password" description={email} />
      <Card className="space-y-4 p-6 text-sm">
        <p>You sign in with Google, so you don&apos;t need a password. You can add one to sign in with your email too.</p>
        {options.data?.email ? (
          <Button onClick={send} loading={sending}>
            Mail me a link
          </Button>
        ) : (
          <p className="text-muted">Email isn&apos;t set up here. Another Admin can give you a temporary password from Settings, Team.</p>
        )}
      </Card>
    </div>
  );
}
