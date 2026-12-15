import { Badge } from "@/components/ui/badge";
import type { DisplayStatus } from "@/lib/api/consultations";
import { statusLabel } from "@/lib/consultations/display";

const BADGE_VARIANT: Record<
  DisplayStatus,
  "default" | "secondary" | "outline"
> = {
  upcoming: "default",
  past: "outline",
  completed: "secondary",
  cancelled: "outline",
};

/**
 * The one display-status presentation, shared by the student and admin tables
 * so a status never renders differently between the two pages. Purely
 * presentational: the status itself is derived by the database (DATA-20).
 */
export function StatusBadge({ status }: { status: DisplayStatus }) {
  return (
    <Badge
      variant={BADGE_VARIANT[status]}
      className={
        status === "cancelled"
          ? "border-destructive/40 text-destructive"
          : undefined
      }
    >
      {statusLabel(status)}
    </Badge>
  );
}
