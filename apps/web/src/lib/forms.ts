import type { FieldValues, Path, UseFormSetError } from "react-hook-form";
import { toast } from "sonner";
import { ApiError } from "./api";

/** Shows API validation errors next to their fields; anything else becomes a toast. */
export function handleFormError<T extends FieldValues>(err: unknown, setError?: UseFormSetError<T>) {
  if (err instanceof ApiError && err.fieldErrors.length && setError) {
    for (const fe of err.fieldErrors) setError(fe.path as Path<T>, { message: fe.message });
    return;
  }
  toast.error(err instanceof Error ? err.message : "Something went wrong");
}
