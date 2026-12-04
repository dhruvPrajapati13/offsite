"use client";

import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { toast } from "sonner";
import { z } from "zod";
import { changePasswordSchema } from "@offsite/shared";
import { api } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { handleFormError } from "@/lib/forms";
import { Button } from "@/components/ui/button";
import { Field, Input } from "@/components/ui/form";
import { Card, PageHeader } from "@/components/ui/misc";

const schema = changePasswordSchema
  .extend({ confirm: z.string() })
  .refine((v) => v.newPassword === v.confirm, { message: "Passwords don't match", path: ["confirm"] });

export default function AccountPage() {
  const { me, reloadMe } = useAuth();
  const form = useForm({ resolver: zodResolver(schema), defaultValues: { currentPassword: "", newPassword: "", confirm: "" } });
  const { errors, isSubmitting } = form.formState;

  const onSubmit = form.handleSubmit(async ({ currentPassword, newPassword }) => {
    try {
      await api("/auth/change-password", { method: "POST", body: { currentPassword, newPassword } });
      toast.success("Password changed");
      form.reset();
      await reloadMe();
    } catch (err) {
      handleFormError(err, form.setError);
    }
  });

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
