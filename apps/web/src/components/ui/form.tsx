"use client";

import { SearchPopup } from "./search-select";
import { forwardRef, useCallback, useId, useState, type InputHTMLAttributes, type ReactNode, type SelectHTMLAttributes, type TextareaHTMLAttributes } from "react";
import { cn } from "@/lib/utils";

const control =
  "w-full rounded-lg border border-line-strong bg-white px-3 text-sm text-text placeholder:text-muted/80 shadow-xs transition-[border-color,box-shadow] duration-150 hover:border-ink-400 focus:border-brand-500 focus:outline-none focus:ring-3 focus:ring-brand-500/15 disabled:bg-ink-50 disabled:text-muted aria-[invalid=true]:border-red-400 aria-[invalid=true]:focus:ring-red-500/15";

export const Input = forwardRef<HTMLInputElement, InputHTMLAttributes<HTMLInputElement>>(function Input(
  { className, ...rest },
  ref,
) {
  return <input ref={ref} className={cn(control, "h-10", className)} {...rest} />;
});

export const Textarea = forwardRef<HTMLTextAreaElement, TextareaHTMLAttributes<HTMLTextAreaElement>>(function Textarea(
  { className, ...rest },
  ref,
) {
  return <textarea ref={ref} className={cn(control, "py-2 min-h-[72px]", className)} {...rest} />;
});

function changeSelection(select: HTMLSelectElement, value: string) {
  select.value = value;
  select.dispatchEvent(new Event("input", { bubbles: true }));
  select.dispatchEvent(new Event("change", { bubbles: true }));
}

export const Select = forwardRef<HTMLSelectElement, SelectHTMLAttributes<HTMLSelectElement>>(function Select(
  { className, children, onKeyDown, onMouseDown, onClick, ...rest },
  ref,
) {
  // Keep the real select for validation, form libraries, default values and change events.
  // Read its rendered options on open, including optgroups and dynamically loaded labels.
  const [anchor, setAnchor] = useState<HTMLSelectElement | null>(null);
  const hide = useCallback(() => setAnchor(null), []);
  const listId = useId();
  return (
    <>
      <select
        ref={ref}
        className={cn(control, "h-10 cursor-pointer pr-8", className)}
        {...rest}
        aria-expanded={!!anchor}
        aria-controls={anchor ? listId : undefined}
        onMouseDown={(e) => {
          onMouseDown?.(e);
          if (e.button === 0) e.preventDefault();
        }}
        onClick={(e) => {
          onClick?.(e);
          e.preventDefault();
          setAnchor(anchor ? null : e.currentTarget);
        }}
        onKeyDown={(e) => {
          onKeyDown?.(e);
          if (!e.defaultPrevented && ["Enter", " ", "ArrowDown", "ArrowUp"].includes(e.key)) {
            e.preventDefault();
            setAnchor(e.currentTarget);
          }
        }}
      >
        {children}
      </select>
      {anchor && !rest.disabled && (
        <SearchPopup
          anchor={anchor}
          listId={listId}
          value={anchor.value}
          options={Array.from(anchor.options).filter((o) => !o.matches(":disabled") && !o.hidden).map((o) => ({
            value: o.value, label: o.label, group: o.closest("optgroup")?.label,
          }))}
          onClose={hide}
          onChange={(value) => changeSelection(anchor, value)}
        />
      )}
    </>
  );
});

/** Label + control + hint/error. Pass the control as a render function to get its id wired up. */
export function Field({
  label,
  error,
  hint,
  required,
  className,
  children,
}: {
  label: string;
  error?: string;
  hint?: string;
  required?: boolean;
  className?: string;
  children: (props: { id: string; "aria-invalid": boolean; "aria-describedby"?: string }) => ReactNode;
}) {
  const id = useId();
  const msgId = `${id}-msg`;
  return (
    <div className={cn("space-y-1.5", className)}>
      <label htmlFor={id} className="block text-[13px] font-medium text-text">
        {label}
        {required && <span className="text-red-600"> *</span>}
      </label>
      {children({ id, "aria-invalid": !!error, "aria-describedby": error || hint ? msgId : undefined })}
      {error ? (
        <p id={msgId} className="text-xs text-red-700">
          {error}
        </p>
      ) : hint ? (
        <p id={msgId} className="text-xs text-muted">
          {hint}
        </p>
      ) : null}
    </div>
  );
}

export function Checkbox({ label, description, ...rest }: InputHTMLAttributes<HTMLInputElement> & { label: ReactNode; description?: string }) {
  return (
    <label className="flex items-start gap-2.5 text-sm cursor-pointer">
      <input type="checkbox" className="mt-0.5 h-4 w-4 cursor-pointer rounded border-line accent-brand-600" {...rest} />
      <span>
        <span className="text-text">{label}</span>
        {description && <span className="block text-xs text-muted">{description}</span>}
      </span>
    </label>
  );
}
