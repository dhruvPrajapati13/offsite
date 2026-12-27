"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useQuery } from "@tanstack/react-query";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { LockKeyhole } from "lucide-react";
import { z } from "zod";
import type { InvitationView } from "@offsite/shared";
import { api } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { handleFormError } from "@/lib/forms";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/form";
import { Spinner } from "@/components/ui/misc";
import { AuthInput } from "../auth-input";
import { useToken } from "../use-token";

export default function JoinPage() {
  const token = useToken();
  const invitation = useQuery({
    queryKey: ["invitation", token],
    queryFn: () => api<InvitationView>("/auth/invitation", { method: "POST", body: { token } }),
    enabled: !!token,
    retry: false,
    staleTime: Infinity,
  });

  if (token === "" || invitation.error) {
    return (
      <>
        <h1 className="text-3xl font-semibold tracking-tight">{token === "" ? "This link is incomplete" : "This invite can’t be used"}</h1>
        <p className="mt-3 text-[15px] leading-6 text-muted">
          {token === "" ? "Open the link from the mail again." : invitation.error!.message} Already joined?{" "}
          <Link href="/login" className="font-semibold text-brand-700 hover:underline">
            Sign in
          </Link>
        </p>
      </>
    );
  }
  if (!token || !invitation.data) return <Spinner label="Opening your invite" />;
  return <JoinForm token={token} invitation={invitation.data} />;
}

const schema = z.object({ password: z.string().trim().min(1, "Enter your password") });

function JoinForm({ token, invitation }: { token: string; invitation: InvitationView }) {
  const { acceptInvitation, me } = useAuth();
  const router = useRouter();
  const { hasAccount, needsPassword, email } = invitation;
  const form = useForm({ resolver: zodResolver(schema), defaultValues: { password: "" } });
  const { errors, isSubmitting } = form.formState;
  const onSubmit = form.handleSubmit(async ({ password }) => {
    try {
      router.replace(`/c/${await acceptInvitation({ token, password })}/projects`);
    } catch (err) {
      handleFormError(err, form.setError);
    }
  });

  return (
    <>
      <h1 className="text-3xl font-semibold tracking-tight sm:text-4xl">Join {invitation.companyName}</h1>
      <p className="mt-2 text-[15px] leading-6 text-muted">
        {invitation.invitedBy} invited you as <strong className="font-semibold text-text">{invitation.roleName}</strong>.{" "}
        {needsPassword
          ? "You sign in with Google, so add a password to your account first."
          : hasAccount
            ? "Enter your own Offsite password to join."
            : "Enter the password from your invite mail. You’ll choose your own next."}
      </p>
      {me && me.user.email !== email && (
        <p className="mt-4 rounded-lg bg-surface px-3 py-2 text-sm text-text-2">
          You&apos;re signed in as {me.user.email}. Joining signs that account out in this browser.
        </p>
      )}
      <form name="join" onSubmit={onSubmit} className="mt-8 space-y-5 [&_label]:mb-2 [&_label]:text-sm" noValidate>
        {/* Lets a password manager save or fill the right account. */}
        <div>
          <p className="text-sm font-medium">Login ID</p>
          <p className="mt-1 break-words text-[15px] text-muted">{email}</p>
          <input type="email" name="email" autoComplete="username" value={email} readOnly hidden />
        </div>
        <Field label="Password" error={errors.password?.message}>
          {(p) => <AuthInput {...p} icon={LockKeyhole} type="password" autoComplete="current-password" {...form.register("password")} />}
        </Field>
        <Button type="submit" className="h-12 w-full justify-center rounded-[10px] text-[15px] font-semibold" loading={isSubmitting}>
          Join {invitation.companyName}
        </Button>
      </form>
      {hasAccount && (
        <p className="mt-6 text-center text-sm text-muted">
          {needsPassword ? "No password yet?" : "Forgot it?"}{" "}
          <Link href="/forgot-password" className="font-semibold text-brand-700 hover:underline">
            {needsPassword ? "Add one" : "Choose a new password"}
          </Link>
          , then open the invite again.
        </p>
      )}
    </>
  );
}
