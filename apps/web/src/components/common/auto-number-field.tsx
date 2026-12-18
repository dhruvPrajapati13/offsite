"use client";

import { useRef, useState } from "react";
import { SquarePen } from "lucide-react";
import { Field, Input } from "@/components/ui/form";

/**
 * A number the app fills in (Party ID, payment number), with a pencil to type another one.
 * The value stays empty until it's changed, so the server hands out the next free number when saving.
 */
export function AutoNumberField({
  label,
  required,
  error,
  className,
  value,
  suggested,
  onChange,
}: {
  label: string;
  required?: boolean;
  error?: string;
  className?: string;
  value: string;
  /** The number it will get if left alone. */
  suggested?: string;
  onChange: (value: string) => void;
}) {
  const [editing, setEditing] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  return (
    <Field label={label} required={required} error={error} className={className}>
      {(p) => (
        <div className="relative">
          <Input
            {...p}
            ref={input}
            className="pr-10"
            readOnly={!editing}
            value={editing ? value : value || (suggested ?? "")}
            placeholder={editing && suggested ? `Auto (${suggested})` : undefined}
            onChange={(e) => onChange(e.target.value)}
          />
          {!editing && (
            <button
              type="button"
              aria-label={`Change ${label}`}
              title="Change"
              onClick={() => {
                if (!value && suggested) onChange(suggested);
                setEditing(true);
                input.current?.focus();
              }}
              className="absolute right-1 top-1 rounded-md p-1.5 text-muted hover:bg-ink-50 hover:text-text"
            >
              <SquarePen className="h-4 w-4" />
            </button>
          )}
        </div>
      )}
    </Field>
  );
}
