"use client";

import { useId, useMemo, useState, type ChangeEvent } from "react";

import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  availableSlotTimes,
  changeSlotDate,
  toSlotFields,
  type SlotValue,
} from "@/lib/consultations/booking";

// Matches Input's visual treatment; the native select keeps the platform
// picker/arrow because it is accessible, mobile-friendly and dismisses on
// selection (unlike a custom menu inside the table's scroll container).
const SELECT_CLASS =
  "flex h-9 w-full rounded-md border border-input bg-transparent px-3 py-1 text-base shadow-sm transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50 md:text-sm";

/**
 * Date + 15-minute time controls shared by booking and rescheduling
 * (BOOK-04/06). The time list is generated from `availableSlotTimes`, so it
 * only ever offers values that `validateSlotInput` accepts (future, aligned
 * and valid in the local time zone, including DST gaps).
 *
 * `now` is a snapshot refreshed on a date change: options stay stable while
 * the user edits, and a boundary that passes while the form is open is still
 * caught by `validateSlotInput` and the server.
 */
export function SlotPicker({
  value,
  onChange,
  error = null,
  disabled = false,
  autoFocus = false,
}: {
  value: SlotValue;
  onChange: (next: SlotValue) => void;
  error?: string | null;
  disabled?: boolean;
  autoFocus?: boolean;
}) {
  const pickerId = useId();
  const dateId = `${pickerId}-date`;
  const timeId = `${pickerId}-time`;
  const errorId = `${pickerId}-slot-error`;
  const hintId = `${pickerId}-slot-hint`;

  const [now, setNow] = useState(() => new Date());
  const availableTimes = useMemo(
    () => availableSlotTimes(value.date, now),
    [value.date, now],
  );
  const today = toSlotFields(now).date;
  const hasTimes = availableTimes.length > 0;
  const timeDisabled = disabled || !value.date || !hasTimes;

  const placeholder = !value.date
    ? "Select a date first"
    : hasTimes
      ? "Select a time"
      : "No times available";

  const hint = value.date && !hasTimes && !error;
  const describedBy =
    [error ? errorId : "", hint ? hintId : ""].filter(Boolean).join(" ") ||
    undefined;

  const handleDateChange = (event: ChangeEvent<HTMLInputElement>) => {
    const nextNow = new Date();
    setNow(nextNow);
    // Retains a still-valid time, otherwise clears it (never keeps an invalid
    // value that the dropdown no longer offers).
    onChange(changeSlotDate(value, event.target.value, nextNow));
  };

  const handleTimeChange = (event: ChangeEvent<HTMLSelectElement>) => {
    onChange({ ...value, time: event.target.value });
  };

  return (
    <div className="flex flex-col gap-3">
      <div className="grid gap-2">
        <Label htmlFor={dateId}>Date</Label>
        <Input
          id={dateId}
          type="date"
          min={today}
          value={value.date}
          onChange={handleDateChange}
          disabled={disabled}
          required
          autoFocus={autoFocus}
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? errorId : undefined}
        />
      </div>

      <div className="grid gap-2">
        <Label htmlFor={timeId}>Time</Label>
        <select
          id={timeId}
          className={SELECT_CLASS}
          value={value.time}
          onChange={handleTimeChange}
          disabled={timeDisabled}
          required
          aria-invalid={error ? true : undefined}
          aria-describedby={describedBy}
        >
          <option value="">{placeholder}</option>
          {availableTimes.map((time) => (
            <option key={time} value={time}>
              {time}
            </option>
          ))}
        </select>
        {hint ? (
          <p id={hintId} className="text-sm text-muted-foreground">
            No available times for this date.
          </p>
        ) : null}
      </div>

      {error ? (
        <p id={errorId} role="alert" className="text-sm text-destructive">
          {error}
        </p>
      ) : null}
    </div>
  );
}
