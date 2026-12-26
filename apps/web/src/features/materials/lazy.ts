import dynamic from "next/dynamic";
import { loadPart } from "@/lib/load-part";

const load = () => loadPart(() => import("./forms"));

/** The Material tab's forms, loaded after the tab itself. */
export const MaterialBillDrawer = dynamic(() => load().then((m) => m.MaterialBillDrawer), { ssr: false });
export const MaterialDetailDrawer = dynamic(() => load().then((m) => m.MaterialDetailDrawer), { ssr: false });
export const MaterialPickerDrawer = dynamic(() => load().then((m) => m.MaterialPickerDrawer), { ssr: false });
export const PendingReceiveDrawer = dynamic(() => load().then((m) => m.PendingReceiveDrawer), { ssr: false });
export const PurchaseOrderFormDrawer = dynamic(() => load().then((m) => m.PurchaseOrderFormDrawer), { ssr: false });
export const ReceivedFormDrawer = dynamic(() => load().then((m) => m.ReceivedFormDrawer), { ssr: false });
export const RequestFormDrawer = dynamic(() => load().then((m) => m.RequestFormDrawer), { ssr: false });
export const RequestsDrawer = dynamic(() => load().then((m) => m.RequestsDrawer), { ssr: false });
export const TransferFormDrawer = dynamic(() => load().then((m) => m.TransferFormDrawer), { ssr: false });
export const TransferInDrawer = dynamic(() => load().then((m) => m.TransferInDrawer), { ssr: false });
export const UsageFormDrawer = dynamic(() => load().then((m) => m.UsageFormDrawer), { ssr: false });
