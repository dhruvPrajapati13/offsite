import { useState, type ComponentProps } from "react";
import { Eye, EyeOff, type LucideIcon } from "lucide-react";
import { Input } from "@/components/ui/form";
import { cn } from "@/lib/utils";

export function AuthInput({ icon: Icon, type, ...props }: ComponentProps<typeof Input> & { icon: LucideIcon }) {
  const [revealed, setRevealed] = useState(false);
  const password = type === "password";
  return (
    <div className="relative">
      <Icon className="pointer-events-none absolute top-1/2 left-3.5 size-[18px] -translate-y-1/2 text-ink-400" strokeWidth={1.8} aria-hidden />
      <Input {...props} type={password && revealed ? "text" : type}
        className={cn("h-12 rounded-[10px] pl-11 text-base placeholder:text-ink-400 sm:text-[15px]", password && "pr-12")} />
      {password && (
        <button
          type="button"
          aria-controls={props.id}
          onClick={() => setRevealed(!revealed)}
          className="absolute inset-y-1 right-1 grid w-10 place-items-center rounded-lg text-muted hover:bg-surface hover:text-text"
        >
          {revealed ? <EyeOff size={18} aria-hidden /> : <Eye size={18} aria-hidden />}
          <span className="sr-only">{revealed ? "Hide password" : "Show password"}</span>
        </button>
      )}
    </div>
  );
}
