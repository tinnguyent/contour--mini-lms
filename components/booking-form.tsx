"use client";

import { useId, useState, type FormEvent } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";

import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { createConsultation } from "@/lib/api/consultations-client";
import { apiErrorMessage, type ApiError } from "@/lib/api/error";
import {
  nextSlotBoundary,
  toSlotInputValue,
  validateSlotInput,
} from "@/lib/consultations/booking";
import {
  createConsultationSchema,
  type CreateConsultationInput,
} from "@/lib/schemas/consultations";

// The API schema (minus the slot) is the single source of truth for the
// 400-level field rules (BOOK-05). The slot is validated separately because
// "future" and "aligned" are 422 business rules in the API, not schema rules.
const detailsSchema = createConsultationSchema.omit({ scheduledAt: true });

type DetailsField = "firstName" | "lastName" | "reason";

/**
 * Booking form (BOOK-01..05). It owns its create mutation and invalidates the
 * list on success, so the server-derived row replaces local state (the T9
 * pattern). Every validation message is ours: the form is `noValidate`, and
 * `min`/`step` on the datetime input are picker affordances only.
 */
export function BookingForm({
  userId,
  defaultFirstName,
  defaultLastName,
  onBooked,
  onClose,
}: {
  userId: string;
  defaultFirstName: string;
  defaultLastName: string;
  onBooked: () => void;
  onClose: () => void;
}) {
  const queryClient = useQueryClient();
  const formId = useId();

  const [firstName, setFirstName] = useState(defaultFirstName);
  const [lastName, setLastName] = useState(defaultLastName);
  const [reason, setReason] = useState("");
  const [slot, setSlot] = useState("");
  const [fieldErrors, setFieldErrors] = useState<
    Partial<Record<DetailsField, string>>
  >({});
  const [slotError, setSlotError] = useState<string | null>(null);

  const create = useMutation<void, ApiError, CreateConsultationInput>({
    mutationFn: (input) => createConsultation(input),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["consultations", userId] });
      onBooked();
    },
  });

  // Picker affordance only; validateSlotInput remains authoritative (BOOK-04).
  const minSlot = toSlotInputValue(nextSlotBoundary(new Date()));

  const firstNameErrorId = `${formId}-first-name-error`;
  const lastNameErrorId = `${formId}-last-name-error`;
  const reasonErrorId = `${formId}-reason-error`;
  const slotErrorId = `${formId}-slot-error`;

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (create.isPending) return;

    const details = detailsSchema.safeParse({ firstName, lastName, reason });
    const nextFieldErrors: Partial<Record<DetailsField, string>> = {};
    if (!details.success) {
      for (const issue of details.error.issues) {
        const key = issue.path.map(String).join(".");
        if (
          (key === "firstName" || key === "lastName" || key === "reason") &&
          !nextFieldErrors[key]
        ) {
          nextFieldErrors[key] = issue.message;
        }
      }
    }

    const slotResult = validateSlotInput(slot);
    setFieldErrors(nextFieldErrors);
    setSlotError(slotResult.ok ? null : slotResult.message);

    if (!details.success || !slotResult.ok) return;

    // Final guard with the exact API schema before sending the payload.
    const payload = createConsultationSchema.safeParse({
      ...details.data,
      scheduledAt: slotResult.iso,
    });
    if (!payload.success) return;

    create.mutate(payload.data);
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-xl">Book a consultation</CardTitle>
        <CardDescription>
          Choose a 15-minute slot in your local time.
        </CardDescription>
      </CardHeader>
      <CardContent>
        {/* noValidate: every check runs in handleSubmit with our own messages. */}
        <form
          onSubmit={handleSubmit}
          noValidate
          className="flex flex-col gap-4"
        >
          <div className="grid gap-2">
            <Label htmlFor={`${formId}-first-name`}>First name</Label>
            <Input
              id={`${formId}-first-name`}
              value={firstName}
              onChange={(event) => setFirstName(event.target.value)}
              autoComplete="given-name"
              maxLength={100}
              required
              autoFocus
              aria-invalid={fieldErrors.firstName ? true : undefined}
              aria-describedby={
                fieldErrors.firstName ? firstNameErrorId : undefined
              }
            />
            {fieldErrors.firstName ? (
              <p id={firstNameErrorId} className="text-sm text-destructive">
                {fieldErrors.firstName}
              </p>
            ) : null}
          </div>

          <div className="grid gap-2">
            <Label htmlFor={`${formId}-last-name`}>Last name</Label>
            <Input
              id={`${formId}-last-name`}
              value={lastName}
              onChange={(event) => setLastName(event.target.value)}
              autoComplete="family-name"
              maxLength={100}
              required
              aria-invalid={fieldErrors.lastName ? true : undefined}
              aria-describedby={
                fieldErrors.lastName ? lastNameErrorId : undefined
              }
            />
            {fieldErrors.lastName ? (
              <p id={lastNameErrorId} className="text-sm text-destructive">
                {fieldErrors.lastName}
              </p>
            ) : null}
          </div>

          <div className="grid gap-2">
            <Label htmlFor={`${formId}-reason`}>Reason</Label>
            <Input
              id={`${formId}-reason`}
              value={reason}
              onChange={(event) => setReason(event.target.value)}
              maxLength={500}
              required
              aria-invalid={fieldErrors.reason ? true : undefined}
              aria-describedby={
                fieldErrors.reason ? reasonErrorId : undefined
              }
            />
            {fieldErrors.reason ? (
              <p id={reasonErrorId} className="text-sm text-destructive">
                {fieldErrors.reason}
              </p>
            ) : null}
          </div>

          <div className="grid gap-2">
            <Label htmlFor={`${formId}-slot`}>Date and time</Label>
            <Input
              id={`${formId}-slot`}
              type="datetime-local"
              step={900}
              min={minSlot}
              value={slot}
              onChange={(event) => {
                setSlot(event.target.value);
                setSlotError(null);
              }}
              required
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
          </div>

          {create.error ? (
            <p role="alert" className="text-sm text-destructive">
              {apiErrorMessage(create.error.code)}
            </p>
          ) : null}

          <div className="flex flex-wrap gap-2">
            <Button type="submit" disabled={create.isPending}>
              {create.isPending ? "Booking…" : "Book consultation"}
            </Button>
            <Button
              type="button"
              variant="outline"
              onClick={onClose}
              disabled={create.isPending}
            >
              Close
            </Button>
          </div>
        </form>
      </CardContent>
    </Card>
  );
}
