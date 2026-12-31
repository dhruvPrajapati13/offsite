"use client";

import { useCallback, useId, useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { createPortal } from "react-dom";
import { Check, ChevronDown, Search } from "lucide-react";
import { cn } from "@/lib/utils";

export interface SearchOption {
  value: string;
  label: string;
  /** Shown after the label, muted (e.g. the party type). Searched too. */
  hint?: string;
  /** Options with the same group are listed under one heading, in the order they come. */
  group?: string;
}

/**
 * A select with a search box, for long lists such as parties. Behaves like a native select for forms: give it
 * the id and aria props from <Field>. The list opens in a portal, so drawers and dialogs don't clip it.
 */
export function SearchSelect({
  id,
  value,
  onChange,
  options,
  placeholder = "Select",
  searchPlaceholder = "Search",
  disabled,
  className,
  autoFocus,
  ...aria
}: {
  id?: string;
  value: string;
  onChange: (value: string) => void;
  options: SearchOption[];
  /** Shown when nothing is picked; picking it again clears the value ("" option). */
  placeholder?: string;
  searchPlaceholder?: string;
  disabled?: boolean;
  className?: string;
  autoFocus?: boolean;
  "aria-invalid"?: boolean;
  "aria-describedby"?: string;
  "aria-label"?: string;
}) {
  const [anchor, setAnchor] = useState<HTMLButtonElement | null>(null);
  const open = !!anchor;
  const listId = useId();
  const selected = options.find((o) => o.value === value);
  const hide = useCallback(() => setAnchor(null), []);
  return (
    <>
      <button
        id={id}
        type="button"
        role="combobox"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? listId : undefined}
        disabled={disabled}
        autoFocus={autoFocus}
        onClick={(e) => setAnchor(open ? null : e.currentTarget)}
        onKeyDown={(e) => {
          if (!open && (e.key === "ArrowDown" || e.key === "Enter" || e.key === " ")) {
            e.preventDefault();
            setAnchor(e.currentTarget);
          }
        }}
        className={cn(
          "flex h-10 w-full items-center gap-2 rounded-lg border border-line-strong bg-white px-3 text-left text-sm shadow-xs transition-[border-color,box-shadow] duration-150 hover:border-ink-400 focus:border-brand-500 focus:outline-none focus:ring-3 focus:ring-brand-500/15 disabled:bg-ink-50 disabled:text-muted aria-[invalid=true]:border-red-400",
          className,
        )}
        {...aria}
      >
        <span className={cn("min-w-0 flex-1 truncate", !selected?.value && "text-muted")}>
          {selected ? (
            <>
              {selected.label}
              {selected.hint && <span className="text-muted"> ({selected.hint})</span>}
            </>
          ) : (
            placeholder
          )}
        </span>
        <ChevronDown className="h-4 w-4 shrink-0 text-muted" aria-hidden />
      </button>
      {anchor && !disabled && <SearchPopup anchor={anchor} listId={listId} options={options} value={value} onChange={onChange} onClose={hide} searchPlaceholder={searchPlaceholder} />}
    </>
  );
}

function place(anchor: HTMLElement) {
  const r = anchor.getBoundingClientRect();
  // The part of the screen a phone's keyboard leaves free.
  const view = window.visualViewport;
  const viewTop = view?.offsetTop ?? 0;
  const below = viewTop + (view?.height ?? window.innerHeight) - r.bottom - 8;
  const above = r.top - viewTop - 8;
  const up = below < 260 && above > below;
  const screen = document.documentElement.clientWidth;
  const width = Math.min(Math.max(r.width, 260), screen - 16);
  return {
    left: Math.max(8, Math.min(r.left, screen - width - 8)),
    width,
    maxHeight: Math.min(360, up ? above : below),
    ...(up ? { bottom: window.innerHeight - r.top + 4 } : { top: r.bottom + 4 }),
  };
}

export function SearchPopup({ anchor, listId, options, value, onChange, onClose, searchPlaceholder = "Search" }: {
  anchor: HTMLElement;
  listId: string;
  options: SearchOption[];
  value: string;
  onChange: (value: string) => void;
  onClose: () => void;
  searchPlaceholder?: string;
}) {
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(() => Math.max(0, options.findIndex((o) => o.value === value)));
  const [pos, setPos] = useState(() => place(anchor));
  const popup = useRef<HTMLDivElement>(null);
  const list = useRef<HTMLUListElement>(null);

  const filtered = useMemo(() => {
    const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
    if (!words.length) return options;
    return options.filter((o) => {
      const text = `${o.label} ${o.hint ?? ""} ${o.group ?? ""}`.toLowerCase();
      return words.every((w) => text.includes(w));
    });
  }, [options, query]);

  function close(refocus = true) {
    onClose();
    if (refocus) anchor.focus();
  }
  function pick(v: string) {
    onChange(v);
    close();
  }

  useLayoutEffect(() => {
    const onMove = () => setPos(place(anchor));
    window.addEventListener("resize", onMove);
    window.visualViewport?.addEventListener("resize", onMove);
    window.addEventListener("scroll", onMove, true);
    const onDown = (e: MouseEvent) => {
      const t = e.target as Node;
      if (!popup.current?.contains(t) && !anchor.contains(t)) onClose();
    };
    document.addEventListener("mousedown", onDown);
    return () => {
      window.removeEventListener("resize", onMove);
      window.visualViewport?.removeEventListener("resize", onMove);
      window.removeEventListener("scroll", onMove, true);
      document.removeEventListener("mousedown", onDown);
    };
  }, [anchor, onClose]);

  // Keep the highlighted option in view while moving with the arrow keys.
  useEffect(() => {
    list.current?.querySelector<HTMLElement>(`[data-index="${active}"]`)?.scrollIntoView({ block: "nearest" });
  }, [active]);

  function onKey(e: KeyboardEvent) {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setActive((a) => Math.min(filtered.length - 1, a + 1));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setActive((a) => Math.max(0, a - 1));
    } else if (e.key === "Enter") {
      e.preventDefault();
      if (filtered[active]) pick(filtered[active].value);
    } else if (e.key === "Escape") {
      // Only the list closes, not the drawer around it.
      e.preventDefault();
      e.stopPropagation();
      close();
    } else if (e.key === "Tab") {
      close(false);
    }
  }

  return createPortal(
    <div
      ref={popup}
      className="menu-enter fixed z-[70] flex flex-col overflow-hidden rounded-xl border border-line bg-white shadow-pop"
      style={pos}
    >
      <div className="relative border-b border-line p-2">
        <Search className="pointer-events-none absolute left-[18px] top-1/2 h-4 w-4 -translate-y-1/2 text-muted" aria-hidden />
        <input
          autoFocus
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            setActive(0);
          }}
          onKeyDown={onKey}
          placeholder={searchPlaceholder}
          aria-label={searchPlaceholder}
          aria-controls={listId}
          aria-activedescendant={listId && filtered[active] ? `${listId}-${active}` : undefined}
          className="h-8 w-full rounded-md bg-surface phone:h-10 pl-8 pr-2 text-sm placeholder:text-muted/70 focus:outline-none focus:ring-2 focus:ring-brand-500"
        />
      </div>
      <ul ref={list} id={listId} role="listbox" className="flex-1 overflow-y-auto p-1">
        {filtered.map((o, i) => {
          const heading = o.group && o.group !== filtered[i - 1]?.group ? o.group : null;
          return (
            <li key={`${o.value}-${i}`} role="presentation">
              {heading && <p className="px-2.5 pb-1 pt-2 text-[11px] font-semibold uppercase tracking-wide text-muted">{heading}</p>}
              <div
                id={listId ? `${listId}-${i}` : undefined}
                data-index={i}
                role="option"
                aria-selected={o.value === value}
                onMouseEnter={() => setActive(i)}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => pick(o.value)}
                className={cn(
                  "flex cursor-pointer items-center gap-2 rounded-lg px-2.5 py-2 text-sm phone:py-3",
                  i === active ? "bg-ink-50" : "",
                  !o.value && "text-muted",
                )}
              >
                <span className="min-w-0 flex-1 truncate">
                  {o.label}
                  {o.hint && <span className="text-muted"> ({o.hint})</span>}
                </span>
                {o.value === value && <Check className="h-4 w-4 shrink-0 text-brand-600" aria-hidden />}
              </div>
            </li>
          );
        })}
        {!filtered.length && <li className="px-2.5 py-3 text-sm text-muted">No matches for “{query}”</li>}
      </ul>
    </div>,
    document.body,
  );
}
