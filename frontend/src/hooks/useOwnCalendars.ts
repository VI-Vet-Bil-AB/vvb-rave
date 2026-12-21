"use client";

import { useMutation, useQuery, useQueryClient, type QueryClient } from "@tanstack/react-query";
import { apiDelete, apiGet, apiPost, apiPut } from "@/lib/api";
import type { CalendarsResponse, OwnCalendar } from "@/types/calendar";

/*
 * Rave's own calendars (several per user): the default one, where new events
 * go and which cannot be deleted, and any the user makes. Changes come back
 * at once from every device through the realtime `CalendarChanged`.
 */

export const calendarKeys = {
  calendars: ["calendar-calendars"] as const,
};

export function useOwnCalendars() {
  return useQuery({
    queryKey: calendarKeys.calendars,
    queryFn: () => apiGet<CalendarsResponse>("/calendar/calendars"),
    staleTime: 60_000,
  });
}

/** The user's own calendars, the default first (empty while loading). */
export function useOwnCalendarList(): OwnCalendar[] {
  const { data } = useOwnCalendars();
  return data?.own ?? NONE;
}

const NONE: OwnCalendar[] = [];

/** What the calendar view and lists load again after a change to the calendars. */
export function invalidateCalendars(qc: QueryClient): void {
  qc.invalidateQueries({ queryKey: calendarKeys.calendars });
  qc.invalidateQueries({ queryKey: ["calendar-events"] });
  qc.invalidateQueries({ queryKey: ["calendar-event"] });
}

/** The realtime event (`{"type":"CalendarChanged","data":{calendars,removed}}`). */
export interface CalendarChangedEvent {
  type: "CalendarChanged";
  data?: { calendars?: string[]; removed?: string[] };
}

export function applyCalendarChanged(qc: QueryClient): void {
  invalidateCalendars(qc);
}

export function useCreateCalendar() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: { name: string; color: string }) => apiPost<OwnCalendar>("/calendar/calendars", body),
    onSuccess: () => invalidateCalendars(qc),
  });
}

export function useUpdateCalendar() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, ...body }: { id: number; name?: string; color?: string; default?: boolean; organizer_identity_id?: number }) =>
      apiPut<OwnCalendar>(`/calendar/calendars/${id}`, body),
    onSuccess: () => invalidateCalendars(qc),
  });
}

export function useDeleteCalendar() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: number) => apiDelete(`/calendar/calendars/${id}`),
    onSuccess: () => invalidateCalendars(qc),
  });
}
