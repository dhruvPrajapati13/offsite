"use client";

import { useEffect, useRef, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { X } from "lucide-react";
import { cn } from "@/lib/utils";
import { useIsPhone } from "@/lib/use-is-phone";
import { Button } from "./button";

// Open overlays, innermost last: Escape closes only the top one (e.g. a party drawer over a transaction form).
const escapeStack: { current: () => void }[] = [];
let escapeListening = false;
function onEscapeKey(e: KeyboardEvent) {
  if (e.key === "Escape" && escapeStack.length) escapeStack[escapeStack.length - 1].current();
}

function useEscape(open: boolean, onClose: () => void) {
  const handler = useRef(onClose);
  useEffect(() => {
    handler.current = onClose;
  });
  useEffect(() => {
    if (!open) return;
    const entry = { current: () => handler.current() };
    escapeStack.push(entry);
    if (!escapeListening) {
      document.addEventListener("keydown", onEscapeKey);
      escapeListening = true;
    }
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      escapeStack.splice(escapeStack.indexOf(entry), 1);
      document.body.style.overflow = prev;
    };
  }, [open]);
}

/** Moves focus into a panel, unless a field in it already asked for it with autoFocus. */
function focusPanel(panel: HTMLElement | null) {
  if (panel && !panel.contains(document.activeElement)) panel.focus();
}

/** The buttons under a panel. On phones they share the width, clear of the home bar. */
const bottomBar =
  "flex justify-end gap-2 border-t border-line bg-ink-50/70 px-6 py-3.5 phone:flex-wrap phone:px-4 phone:pt-3 phone:pb-[calc(0.75rem+env(safe-area-inset-bottom))] phone:[&>button]:grow";

/** Right-side panel used for create/edit/detail views, so the list behind stays visible. */
export function Drawer({
  open,
  onClose,
  title,
  description,
  children,
  footer,
  headerActions,
  width = "max-w-xl",
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  description?: string;
  children: ReactNode;
  footer?: ReactNode;
  /** Cancel and Save at the top right instead of in a footer; the close button moves to the left. A footer on phones. */
  headerActions?: ReactNode;
  width?: string;
}) {
  useEscape(open, onClose);
  const phone = useIsPhone();
  const actionsOnTop = !!headerActions && !phone;
  const bottom = footer || (phone && headerActions);
  const panel = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    // On touch screens focusing a field would open the keyboard over the form before anyone has read it.
    if (window.matchMedia("(pointer: coarse)").matches) focusPanel(panel.current);
    else panel.current?.querySelector<HTMLElement>("input:not([readonly]), select, textarea")?.focus();
  }, [open]);
  if (!open || typeof document === "undefined") return null;
  return createPortal(
    <div className="fixed inset-0 z-50 flex justify-end">
      <div className="fade-enter absolute inset-0 bg-ink-950/45" onClick={onClose} aria-hidden />
      <div
        ref={panel}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        tabIndex={-1}
        className={cn("drawer-enter relative flex h-full w-full flex-col bg-white pr-[env(safe-area-inset-right)] outline-none shadow-[-24px_0_48px_-12px_rgb(10_16_28/0.25)]", width)}
      >
        <header className={cn("flex justify-between gap-4 border-b border-line px-6 phone:px-4 phone:py-3.5", actionsOnTop ? "items-center py-3.5" : "items-start py-5")}>
          {actionsOnTop && (
            <Button variant="ghost" size="icon" onClick={onClose} aria-label="Close" className="-ml-2 shrink-0">
              <X className="h-4 w-4" />
            </Button>
          )}
          <div className={cn("phone:min-w-0", actionsOnTop && "min-w-0 flex-1")}>
            <h2 className="text-[17px] font-semibold tracking-[-0.01em] text-text">{title}</h2>
            {description && <p className={cn("text-[13px] text-muted", actionsOnTop ? "mt-0.5 truncate" : "mt-1")}>{description}</p>}
          </div>
          {actionsOnTop ? (
            <div className="flex shrink-0 items-center gap-2">{headerActions}</div>
          ) : (
            <Button variant="ghost" size="icon" onClick={onClose} aria-label="Close" className="-mr-2 -mt-1">
              <X className="h-4 w-4" />
            </Button>
          )}
        </header>
        <div className="flex-1 overflow-y-auto overscroll-contain px-6 py-5 phone:px-4 phone:py-4">{children}</div>
        {bottom && <footer className={bottomBar}>{bottom}</footer>}
      </div>
    </div>,
    document.body,
  );
}

export function Dialog({
  open,
  onClose,
  title,
  children,
  footer,
  closeButton,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  children: ReactNode;
  footer?: ReactNode;
  closeButton?: boolean;
}) {
  useEscape(open, onClose);
  if (!open || typeof document === "undefined") return null;
  return createPortal(
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 phone:items-end phone:p-0">
      <div className="fade-enter absolute inset-0 bg-ink-950/45" onClick={onClose} aria-hidden />
      <div
        role="dialog"
        aria-modal="true"
        aria-label={title}
        className="dialog-enter relative flex max-h-[calc(100dvh-2rem)] w-full max-w-md flex-col overflow-hidden rounded-2xl bg-white shadow-pop ring-1 ring-ink-950/5 phone:max-w-none phone:rounded-b-none"
      >
        <div className="flex items-center justify-between gap-4 px-6 pt-6 phone:px-4 phone:pt-5">
          <h2 className="min-w-0 text-[17px] font-semibold tracking-[-0.01em] wrap-anywhere">{title}</h2>
          {closeButton && (
            <Button variant="ghost" size="icon" onClick={onClose} aria-label="Close" className="-mr-2">
              <X className="h-4 w-4" />
            </Button>
          )}
        </div>
        <div className="min-h-0 overflow-y-auto overscroll-contain px-6 pt-2 pb-5 text-sm text-muted phone:px-4">{children}</div>
        {footer && <div className={cn(bottomBar, "shrink-0")}>{footer}</div>}
      </div>
    </div>,
    document.body,
  );
}

/** A short panel from the bottom of the screen: menus, filters and section lists on phones. */
export function Sheet({ open, onClose, title, children, footer }: { open: boolean; onClose: () => void; title: string; children: ReactNode; footer?: ReactNode }) {
  useEscape(open, onClose);
  const panel = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const previous = document.activeElement;
    focusPanel(panel.current);
    return () => {
      if (previous instanceof HTMLElement) previous.focus({ preventScroll: true });
    };
  }, [open]);
  if (!open || typeof document === "undefined") return null;
  return createPortal(
    // React passes events up to the row or card that rendered the sheet, which would open it. Stopped here, Escape never
    // gets to the document either, so the sheet closes itself.
    <div
      className="fixed inset-0 z-50 flex items-end justify-center"
      onClick={(e) => e.stopPropagation()}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === "Escape") onClose();
      }}
    >
      <div className="fade-enter absolute inset-0 bg-ink-950/45" onClick={onClose} aria-hidden />
      <div
        ref={panel}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        tabIndex={-1}
        className="sheet-enter relative flex max-h-[85dvh] w-full max-w-2xl flex-col rounded-t-2xl bg-white text-text shadow-pop outline-none"
      >
        <header className="flex items-center justify-between gap-4 py-2.5 pr-2 pl-4">
          <h2 className="min-w-0 truncate text-[17px] font-semibold tracking-[-0.01em]">{title}</h2>
          <Button variant="ghost" size="icon" onClick={onClose} aria-label="Close">
            <X className="h-5 w-5" />
          </Button>
        </header>
        <div className={cn("min-h-0 overflow-y-auto overscroll-contain px-4 pt-1", footer ? "pb-5" : "pb-[calc(1rem+env(safe-area-inset-bottom))]")}>{children}</div>
        {footer && <footer className={cn(bottomBar, "shrink-0")}>{footer}</footer>}
      </div>
    </div>,
    document.body,
  );
}

export function ConfirmDialog({
  open,
  onClose,
  onConfirm,
  title,
  message,
  confirmLabel = "Confirm",
  cancelLabel = "Cancel",
  danger,
  loading,
}: {
  open: boolean;
  onClose: () => void;
  onConfirm: () => void;
  title: string;
  message: ReactNode;
  confirmLabel?: string;
  cancelLabel?: string;
  danger?: boolean;
  loading?: boolean;
}) {
  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={title}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            {cancelLabel}
          </Button>
          <Button variant={danger ? "danger" : "primary"} onClick={onConfirm} loading={loading}>
            {confirmLabel}
          </Button>
        </>
      }
    >
      {message}
    </Dialog>
  );
}
