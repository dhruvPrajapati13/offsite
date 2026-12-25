/** One line of the activity log or a record's history. */
export interface AuditEntry {
  id: string;
  at: string;
  /** Null when the person's account is gone, or the system did it. */
  by: string | null;
  entity: string;
  entityId: string | null;
  action: string;
  /** The record's name, number or amount, when it has one. */
  title: string | null;
  /** Values that changed; on create and delete, the main values. */
  fields: { label: string; from: string | null; to: string | null }[];
}
