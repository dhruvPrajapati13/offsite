import { ComingSoon } from "@/components/common/coming-soon";

export default function TeamSchedulePage() {
  return (
    <ComingSoon
      title="Team Schedule"
      description="Who works where, on which shift, and who turned up"
      milestone="Milestone 3"
      features={[
        "Team directory: office staff, site staff, labour contractors",
        "Weekly and monthly roster board with clash checks",
        "Shifts with grace time and half-day rules",
        "Daily attendance across all projects",
        "Self punch-in with selfie and site geo-fence",
        "Leave requests, balances and holidays",
      ]}
    />
  );
}
