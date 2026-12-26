import dynamic from "next/dynamic";
import { loadPart } from "@/lib/load-part";

/** The drawing viewer, loaded after the list of drawings. */
export const DrawingViewer = dynamic(() => loadPart(() => import("./viewer")).then((m) => m.DrawingViewer), { ssr: false });
