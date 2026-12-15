"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import type { ConsultationJson, DisplayStatus } from "@/lib/api/consultations";
import {
  cancelConsultation,
  setConsultationCompleted,
} from "@/lib/api/consultations-client";
import { apiErrorMessage, type ApiError } from "@/lib/api/error";
import {
  canCancel,
  canToggleComplete,
  formatScheduledAt,
  statusLabel,
} from "@/lib/consultations/display";

const BADGE_VARIANT: Record<
  DisplayStatus,
  "default" | "secondary" | "outline"
> = {
  upcoming: "default",
  past: "outline",
  completed: "secondary",
  cancelled: "outline",
};

function StatusBadge({ status }: { status: DisplayStatus }) {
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

/**
 * One consultation row. Server state is never copied into React state: the two
 * mutations invalidate the user's list query, and the refetched response (with
 * the database-derived display_status) is what re-renders this row.
 */
export function ConsultationRow({
  consultation,
  userId,
}: {
  consultation: ConsultationJson;
  userId: string;
}) {
  const queryClient = useQueryClient();
  const listKey = ["consultations", userId];

  const complete = useMutation<void, ApiError, { completed: boolean }>({
    mutationFn: ({ completed }) =>
      setConsultationCompleted(consultation.id, completed),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: listKey }),
  });

  const cancel = useMutation<void, ApiError>({
    mutationFn: () => cancelConsultation(consultation.id),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: listKey }),
  });

  const isPending = complete.isPending || cancel.isPending;
  const mutationError = complete.error ?? cancel.error;
  const status = consultation.displayStatus;
  const isCompleted = status === "completed";
  const checkboxId = `complete-${consultation.id}`;
  const scheduledAt = formatScheduledAt(consultation.scheduledAt);

  const handleCancel = () => {
    if (window.confirm("Cancel this consultation? This cannot be undone.")) {
      cancel.mutate();
    }
  };

  return (
    <tr className="align-top">
      <td className="whitespace-nowrap p-3">
        <time dateTime={consultation.scheduledAt}>{scheduledAt}</time>
      </td>
      <td className="break-words p-3">{consultation.reason}</td>
      <td className="p-3">
        <StatusBadge status={status} />
      </td>
      <td className="p-3">
        <div className="flex flex-wrap items-center gap-3">
          {canToggleComplete(status) ? (
            <div className="flex items-center gap-2">
              <Checkbox
                id={checkboxId}
                checked={isCompleted}
                disabled={isPending}
                aria-label={`${
                  isCompleted ? "Mark as not completed" : "Mark as completed"
                }: ${consultation.reason} on ${scheduledAt}`}
                onCheckedChange={(checked) =>
                  complete.mutate({ completed: checked === true })
                }
              />
              <Label htmlFor={checkboxId}>Completed</Label>
            </div>
          ) : null}

          {canCancel(status) ? (
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={isPending}
              onClick={handleCancel}
            >
              {cancel.isPending ? "Cancelling…" : "Cancel"}
            </Button>
          ) : null}

          {!canToggleComplete(status) && !canCancel(status) ? (
            <span className="text-sm text-muted-foreground">
              —<span className="sr-only"> No actions available</span>
            </span>
          ) : null}
        </div>

        {mutationError ? (
          <p role="alert" className="mt-2 text-sm text-destructive">
            {apiErrorMessage(mutationError.code)}
          </p>
        ) : null}
      </td>
    </tr>
  );
}
