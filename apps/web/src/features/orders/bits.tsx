"use client";

import type { ApprovalStatus, OrderStatus } from "@offsite/shared";
import { Badge } from "@/components/ui/misc";
import { ApprovalBadge } from "@/features/approvals/components";

/** Approval while it is waiting, then whether the order is still running. */
export function OrderBadge({ order, done }: { order: { status: OrderStatus; approvalStatus: ApprovalStatus }; done?: boolean }) {
  if (order.status === "cancelled") return <Badge tone="red">Cancelled</Badge>;
  if (order.approvalStatus !== "approved") return <ApprovalBadge status={order.approvalStatus} />;
  if (order.status === "closed") return <Badge>Closed</Badge>;
  return done ? <Badge tone="green">Received</Badge> : <Badge tone="blue">Open</Badge>;
}

/** What closing, cancelling or reopening an order does, for the confirmation. */
export const ORDER_ACTIONS: Record<OrderStatus, { title: string; message: string; label: string; done: string }> = {
  closed: { title: "Close this order?", message: "Nothing more is expected on it. What was already received, measured or billed stays. You can reopen it.", label: "Close order", done: "Order closed" },
  cancelled: { title: "Cancel this order?", message: "It stays listed as cancelled and can’t be opened again.", label: "Cancel order", done: "Order cancelled" },
  open: { title: "Reopen this order?", message: "It takes receipts, work and bills again.", label: "Reopen", done: "Order reopened" },
};
