"use client";

import { useState, type FormEvent } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import type { ConsultationJson, DisplayStatus } from "@/lib/api/consultations";
import {
  cancelConsultation,
  rescheduleConsultation,
  setConsultationCompleted,
} from "@/lib/api/consultations-client";
import { apiErrorMessage, type ApiError } from "@/lib/api/error";
import {
  nextSlotBoundary,
  toSlotInputValue,
  validateSlotInput,
} from "@/lib/consultations/booking";
import {
  canCancel,
  canReschedule,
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
 * One consultation row. Server state is never copied into React state: the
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

  const [rescheduleOpen, setRescheduleOpen] = useState(false);
  const [slotValue, setSlotValue] = useState("");
  const [slotError, setSlotError] = useState<string | null>(null);

  const complete = useMutation<void, ApiError, { completed: boolean }>({
    mutationFn: ({ completed }) =>
      setConsultationCompleted(consultation.id, completed),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: listKey }),
  });

  const cancel = useMutation<void, ApiError>({
    mutationFn: () => cancelConsultation(consultation.id),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: listKey }),
  });

  const reschedule = useMutation<void, ApiError, string>({
    mutationFn: (scheduledAt) =>
      rescheduleConsultation(consultation.id, scheduledAt),
    onSuccess: () => {
      setRescheduleOpen(false);
      queryClient.invalidateQueries({ queryKey: listKey });
    },
    onError: (error) => {
      // The row may have moved on elsewhere; refresh so stale affordances go.
      if (error.code === "INVALID_STATE" || error.code === "NOT_FOUND") {
        queryClient.invalidateQueries({ queryKey: listKey });
      }
    },
  });

  const isPending =
    complete.isPending || cancel.isPending || reschedule.isPending;
  const mutationError = complete.error ?? cancel.error ?? reschedule.error;
  const status = consultation.displayStatus;
  const isCompleted = status === "completed";
  const checkboxId = `complete-${consultation.id}`;
  const scheduledAt = formatScheduledAt(consultation.scheduledAt);

  const showEditor = rescheduleOpen && canReschedule(status);
  const slotInputId = `reschedule-${consultation.id}`;
  const slotErrorId = `${slotInputId}-error`;
  // Picker affordance only; validateSlotInput is the authority (BOOK-04/06).
  const minSlot = toSlotInputValue(nextSlotBoundary(new Date()));

  const openReschedule = () => {
    setSlotValue(toSlotInputValue(new Date(consultation.scheduledAt)));
    setSlotError(null);
    reschedule.reset();
    setRescheduleOpen(true);
  };

  const closeReschedule = () => {
    setRescheduleOpen(false);
    setSlotError(null);
    reschedule.reset();
  };

  const handleReschedule = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (reschedule.isPending) return;

    const result = validateSlotInput(slotValue);
    setSlotError(result.ok ? null : result.message);
    if (result.ok) {
      reschedule.mutate(result.iso);
    }
  };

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
        {showEditor ? (
          <form
            onSubmit={handleReschedule}
            noValidate
            className="flex min-w-56 flex-col gap-2"
          >
            <Label htmlFor={slotInputId}>New date and time</Label>
            <Input
              id={slotInputId}
              type="datetime-local"
              step={900}
              min={minSlot}
              value={slotValue}
              onChange={(event) => {
                setSlotValue(event.target.value);
                setSlotError(null);
              }}
              required
              autoFocus
              aria-invalid={slotError ? true : undefined}
              aria-describedby={slotError ? slotErrorId : undefined}
            />
            {slotError ? (
              <p
                id={slotErrorId}
                role="alert"
                className="text-sm text-destructive"
              >
                {slotError}
              </p>
            ) : null}
            <div className="flex gap-2">
              <Button type="submit" size="sm" disabled={reschedule.isPending}>
                {reschedule.isPending ? "Saving…" : "Save"}
              </Button>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={closeReschedule}
                disabled={reschedule.isPending}
              >
                Close
              </Button>
            </div>
          </form>
        ) : (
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

            {canReschedule(status) ? (
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={isPending}
                onClick={openReschedule}
              >
                Reschedule
              </Button>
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

            {!canToggleComplete(status) &&
            !canReschedule(status) &&
            !canCancel(status) ? (
              <span className="text-sm text-muted-foreground">
                —<span className="sr-only"> No actions available</span>
              </span>
            ) : null}
          </div>
        )}

        {mutationError ? (
          <p role="alert" className="mt-2 text-sm text-destructive">
            {apiErrorMessage(mutationError.code)}
          </p>
        ) : null}
      </td>
    </tr>
  );
}
