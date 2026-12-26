import dynamic from "next/dynamic";
import { loadPart } from "@/lib/load-part";

/** The party form, loaded after the page that uses it. */
export const PartyFormDrawer = dynamic(() => loadPart(() => import("./party-form")).then((m) => m.PartyFormDrawer), { ssr: false });
