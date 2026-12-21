/** A calendar event returned by the API. */
export type CalendarEvent = {
  id: string;
  title: string;
  description: string;
  location: string;
  start_time: string;
  end_time: string;
  all_day: boolean;
  recurrence_rule: string | null;
  attendees: string;
  organizer: string;
  status: string;
  source: string;
  source_uid: string | null;
  meeting_url: string | null;
  color: string | null;
  reminder_minutes: number | null;
  created_at: string;
  updated_at: string;
  /** The series this is an occurrence of (Rave's master id, Google's recurringEventId). */
  series_id?: string;
  /** The occurrence's original start (Rave's own calendar; a CalDAV occurrence's key). */
  recurrence_id?: string;
  /** A meeting someone else organizes that guests may not change (Google, Outlook, CalDAV). */
  guest_copy?: boolean;
  /** Your answer to an invitation in an Outlook or CalDAV calendar (present when you can answer it there). */
  my_response?: "accepted" | "tentative" | "declined" | "needsAction";
  /**
   * The calendars it is shown from, as the calendar's quick list names them
   * (`rave`, `google:<account>:<calendar>`, `cal:<calendar>`): several when
   * the same meeting is in more than one calendar. Absent from older servers.
   */
  calendars?: string[];
  /** Which of Rave's own calendars it is in (absent for other calendars' events and older servers). */
  calendar_id?: number;
};

/** One of the user's own calendars in Rave (`GET /calendar/calendars`). */
export type OwnCalendar = {
  id: number;
  uid: string;
  /** Empty for the default calendar until it is named: the app shows its own word for it. */
  name: string;
  /** A palette name (EVENT_COLORS). */
  color: string;
  /** Where new events go; it cannot be deleted. */
  default: boolean;
  position: number;
  /** Events in it (a repeating event counts once). */
  events: number;
  members: number;
};

export type CalendarsResponse = {
  own: OwnCalendar[];
  /** Calendars other users share with this one (not yet). */
  shared_with_me: unknown[];
};

/** Which occurrences of a repeating event a change or deletion applies to. */
export type RecurrenceScope = "this" | "following" | "all";

/** Body for POST /events. */
export type CreateEventRequest = {
  /** Create in this Google calendar instead of Rav's own. */
  google?: { account_id: number; calendar_id: string };
  /** Or in this CalDAV calendar (its id among the account's calendars). */
  caldav?: number;
  /** Or in this Outlook / Microsoft 365 calendar. */
  graph?: number;
  /** Or in this one of Rave's own calendars (the default when none of these is given). */
  calendar?: number;
  /** IANA zone of local times (for Google). */
  time_zone?: string;
  title: string;
  description?: string;
  location?: string;
  start_time: string;
  end_time: string;
  all_day?: boolean;
  meeting_url?: string;
  color?: string;
  reminder_minutes?: number;
  attendees?: string;
  /** RFC 5545 RRULE value (FREQ=...); absent: does not repeat. */
  recurrence_rule?: string;
};

/** Body for PATCH /events/:id. */
export type UpdateEventRequest = {
  time_zone?: string;
  title?: string;
  description?: string;
  location?: string;
  start_time?: string;
  end_time?: string;
  all_day?: boolean;
  meeting_url?: string;
  color?: string;
  reminder_minutes?: number;
  status?: string;
  attendees?: string;
  /** The repeat rule; "" ends the repetition. */
  recurrence_rule?: string;
  /** Moves an event of Rave's own calendars to this one of them (a repeating event whole). */
  calendar_id?: number;
};

/** User calendar preferences. */
export type CalendarSettings = {
  default_view: string;
  week_starts_on: number;
  show_week_numbers?: boolean;
  working_hours_start: string;
  working_hours_end: string;
  time_format: string;
  zoom_link: string;
  teams_link: string;
  meet_link: string;
  caldav_url: string;
  caldav_username: string;
  caldav_enabled: boolean;
};

/** A meeting link template. */
export type MeetingTemplate = {
  id: number;
  name: string;
  url_template: string;
  icon: string;
  is_default: boolean;
};

/** Response from GET /events. */
export type CalendarEventsResponse = {
  events: CalendarEvent[];
};

/** Response from GET /meeting-templates. */
export type MeetingTemplatesResponse = {
  templates: MeetingTemplate[];
};
