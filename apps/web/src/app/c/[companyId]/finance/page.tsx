import { redirect } from "next/navigation";

export default async function FinancePage({ params }: { params: Promise<{ companyId: string }> }) {
  const { companyId } = await params;
  redirect(`/c/${companyId}/finance/parties`);
}
