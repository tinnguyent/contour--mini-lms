"use client";

import { useState } from "react";
import { useQuery } from "@tanstack/react-query";

import { BookingForm } from "@/components/booking-form";
import { ConsultationRow } from "@/components/consultation-row";
import { LogoutButton } from "@/components/logout-button";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import type { ConsultationsPage, DisplayStatus } from "@/lib/api/consultations";
import { PAGE_SIZE, fetchConsultations } from "@/lib/api/consultations-client";
import { apiErrorMessage, type ApiError } from "@/lib/api/error";
import { STATUS_ORDER, statusLabel } from "@/lib/consultations/display";

function LoadingRows() {
  return (
    <div className="flex flex-col gap-2" aria-busy="true">
      <span className="sr-only">Loading consultations…</span>
      {[0, 1, 2].map((index) => (
        <div key={index} className="h-12 animate-pulse rounded-md bg-muted" />
      ))}
    </div>
  );
}

/**
 * The student dashboard (STU-01..07). Only UI state lives in React: the status
 * filter and the paging offset. Consultation rows live in the TanStack Query
 * cache, keyed by the authenticated user id, and are refreshed by invalidation
 * after a mutation (server responses stay the source of truth).
 */
export function StudentDashboard({
  userId,
  email,
  firstName,
  lastName,
}: {
  userId: string;
  email: string | null;
  firstName: string;
  lastName: string;
}) {
  const [statuses, setStatuses] = useState<DisplayStatus[]>([]);
  const [offset, setOffset] = useState(0);
  const [isBooking, setIsBooking] = useState(false);

  const { data, error, isPending, isFetching, refetch } = useQuery<
    ConsultationsPage,
    ApiError
  >({
    queryKey: ["consultations", userId, statuses, offset],
    queryFn: ({ signal }) =>
      fetchConsultations({ statuses, limit: PAGE_SIZE, offset }, signal),
  });

  const rows = data?.data ?? [];
  const hasFilter = statuses.length > 0;

  const toggleStatus = (status: DisplayStatus, checked: boolean) => {
    setStatuses((current) => {
      const next = new Set(current);
      if (checked) {
        next.add(status);
      } else {
        next.delete(status);
      }
      // Canonical order keeps the query key stable for equivalent filters.
      return STATUS_ORDER.filter((candidate) => next.has(candidate));
    });
    setOffset(0);
  };

  const clearFilters = () => {
    setStatuses([]);
    setOffset(0);
  };

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold">My consultations</h1>
          {email ? (
            <p className="text-sm text-muted-foreground">
              Signed in as {email}
            </p>
          ) : null}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {!isBooking ? (
            <Button type="button" onClick={() => setIsBooking(true)}>
              Book consultation
            </Button>
          ) : null}
          <LogoutButton />
        </div>
      </div>

      {isBooking ? (
        <BookingForm
          userId={userId}
          defaultFirstName={firstName}
          defaultLastName={lastName}
          onBooked={() => {
            setIsBooking(false);
            setOffset(0);
          }}
          onClose={() => setIsBooking(false)}
        />
      ) : null}

      <div className="flex flex-wrap items-end justify-between gap-3">
        <fieldset className="flex flex-col gap-2">
          <legend className="text-sm font-medium">Filter by status</legend>
          <div className="flex flex-wrap gap-4">
            {STATUS_ORDER.map((status) => {
              const id = `filter-${status}`;
              return (
                <div key={status} className="flex items-center gap-2">
                  <Checkbox
                    id={id}
                    checked={statuses.includes(status)}
                    onCheckedChange={(checked) =>
                      toggleStatus(status, checked === true)
                    }
                  />
                  <Label htmlFor={id}>{statusLabel(status)}</Label>
                </div>
              );
            })}
          </div>
        </fieldset>
        {hasFilter ? (
          <Button type="button" variant="ghost" size="sm" onClick={clearFilters}>
            Clear filters
          </Button>
        ) : null}
      </div>

      {error ? (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-destructive/50 bg-destructive/10 p-3 text-sm text-destructive"
        >
          <span>{apiErrorMessage(error.code)}</span>
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={isFetching}
            onClick={() => refetch()}
          >
            Try again
          </Button>
        </div>
      ) : null}

      {isPending ? (
        <LoadingRows />
      ) : error && rows.length === 0 ? null : rows.length === 0 ? (
        <div className="rounded-xl border p-6 text-center text-sm text-muted-foreground">
          {hasFilter ? (
            <>
              <p>No consultations match these statuses.</p>
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="mt-3"
                onClick={clearFilters}
              >
                Clear filters
              </Button>
            </>
          ) : (
            <p>No consultations yet.</p>
          )}
        </div>
      ) : (
        // `contain:paint` stops the table's natural width from propagating a
        // page-level horizontal scrollbar on narrow screens; the card itself
        // still scrolls horizontally to reach the Actions column.
        <div className="overflow-x-auto rounded-xl border [contain:paint]">
          <table className="w-full text-sm">
            <caption className="sr-only">Your consultations</caption>
            <thead className="bg-muted/50 text-left">
              <tr>
                <th scope="col" className="p-3 font-medium">
                  When
                </th>
                <th scope="col" className="p-3 font-medium">
                  Reason
                </th>
                <th scope="col" className="p-3 font-medium">
                  Status
                </th>
                <th scope="col" className="p-3 font-medium">
                  Actions
                </th>
              </tr>
            </thead>
            <tbody>
              {rows.map((consultation) => (
                <ConsultationRow
                  key={consultation.id}
                  consultation={consultation}
                  userId={userId}
                />
              ))}
            </tbody>
          </table>
        </div>
      )}

      {!isPending && (rows.length > 0 || offset > 0) ? (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <span className="text-sm text-muted-foreground" aria-live="polite">
            Page {offset / PAGE_SIZE + 1}
            {isFetching ? " · Updating…" : ""}
          </span>
          <div className="flex gap-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={offset === 0 || isFetching}
              onClick={() => setOffset(Math.max(0, offset - PAGE_SIZE))}
            >
              Previous
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={!data?.pagination.hasMore || isFetching}
              onClick={() => setOffset(offset + PAGE_SIZE)}
            >
              Next
            </Button>
          </div>
        </div>
      ) : null}
    </div>
  );
}
