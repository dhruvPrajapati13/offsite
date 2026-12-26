import dynamic from "next/dynamic";
import { loadPart } from "@/lib/load-part";

/** The money forms, loaded after the page that uses them: together they are bigger than most pages. */
export const loadMoneyForms = () => loadPart(() => import("./forms"));

export const MaterialBillDrawer = dynamic(() => loadMoneyForms().then((m) => m.MaterialBillDrawer), { ssr: false });
export const NewEntry = dynamic(() => loadMoneyForms().then((m) => m.NewEntry), { ssr: false });
export const PartyPaymentDrawer = dynamic(() => loadMoneyForms().then((m) => m.PartyPaymentDrawer), { ssr: false });
export const TransactionDetailDrawer = dynamic(() => loadMoneyForms().then((m) => m.TransactionDetailDrawer), { ssr: false });
export const TransactionFormDrawer = dynamic(() => loadMoneyForms().then((m) => m.TransactionFormDrawer), { ssr: false });
export const UnbilledItemsDrawer = dynamic(() => loadMoneyForms().then((m) => m.UnbilledItemsDrawer), { ssr: false });
