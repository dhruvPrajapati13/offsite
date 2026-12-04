"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";
import { api } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { handleFormError } from "@/lib/forms";
import { Button } from "@/components/ui/button";
import { Field, Input } from "@/components/ui/form";
import { Dialog } from "@/components/ui/overlay";

export function CreateCompanyDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [name, setName] = useState("");
  const [saving, setSaving] = useState(false);
  const { reloadMe } = useAuth();
  const router = useRouter();

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (name.trim().length < 2) return toast.error("Enter a company name");
    setSaving(true);
    try {
      const c = await api<{ id: string }>("/companies", { method: "POST", body: { name } });
      await reloadMe();
      toast.success("Company created");
      onClose();
      setName("");
      router.push(`/c/${c.id}/projects`);
    } catch (err) {
      handleFormError(err);
    } finally {
      setSaving(false);
    }
  }

  return (
    <Dialog open={open} onClose={onClose} title="New company">
      <form onSubmit={submit} className="space-y-4 text-text">
        <p className="text-sm text-muted">You&apos;ll be its Admin. Its data is kept separate from your other companies.</p>
        <Field label="Company name" required>
          {(p) => <Input {...p} value={name} onChange={(e) => setName(e.target.value)} />}
        </Field>
        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" loading={saving}>
            Create company
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
