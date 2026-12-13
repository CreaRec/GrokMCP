import { beforeEach, describe, expect, it, vi } from "vitest";
import { createDAVClient } from "tsdav";
import { TsdavICloudCalendarClient } from "./icloud-client.js";

vi.mock("tsdav", () => ({
  createDAVClient: vi.fn(),
}));

const mockedCreateDAVClient = vi.mocked(createDAVClient);

function sampleIcs(uid: string): string {
  return (
    [
      "BEGIN:VCALENDAR",
      "VERSION:2.0",
      "PRODID:-//test//EN",
      "BEGIN:VEVENT",
      `UID:${uid}`,
      "DTSTAMP:20260301T090000Z",
      "DTSTART;TZID=Europe/Berlin:20260301T100000",
      "DTEND;TZID=Europe/Berlin:20260301T103000",
      "SUMMARY:Existing Title",
      "BEGIN:VALARM",
      "TRIGGER:-PT60M",
      "ACTION:DISPLAY",
      "DESCRIPTION:Reminder",
      "END:VALARM",
      "END:VEVENT",
      "END:VCALENDAR",
    ].join("\r\n") + "\r\n"
  );
}

describe("TsdavICloudCalendarClient.updateEvent", () => {
  const href = "https://caldav.icloud.com/calendars/x/event.ics";
  const existingUid = "preserved-uid-abc";
  const etag = '"etag-123"';
  const calendarUrl = "https://caldav.icloud.com/calendars/x/";

  let fetchCalendarObjects: ReturnType<typeof vi.fn>;
  let updateCalendarObject: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    vi.clearAllMocks();
    fetchCalendarObjects = vi.fn();
    updateCalendarObject = vi.fn();
    mockedCreateDAVClient.mockResolvedValue({
      fetchCalendarObjects,
      updateCalendarObject,
    } as never);
  });

  function client() {
    return new TsdavICloudCalendarClient("user", "app-specific-password", calendarUrl);
  }

  function stubExisting(opts?: { uid?: string; etag?: string }) {
    fetchCalendarObjects.mockResolvedValue([
      {
        url: href,
        data: sampleIcs(opts?.uid ?? existingUid),
        etag: opts?.etag ?? etag,
      },
    ]);
  }

  it("uses existing.parsed.uid when patch.uid is empty and returns it", async () => {
    stubExisting();
    updateCalendarObject.mockResolvedValue(new Response(null, { status: 204 }));

    const result = await client().updateEvent(href, {
      uid: "",
      timeZone: "Europe/Berlin",
      title: "Updated Title",
    });

    expect(result).toEqual(
      expect.objectContaining({
        ok: true,
        data: expect.objectContaining({ uid: existingUid, href }),
      }),
    );

    expect(updateCalendarObject).toHaveBeenCalledTimes(1);
    const calendarObject = updateCalendarObject.mock.calls[0]![0]
      .calendarObject as { data: string; etag?: string; url: string };
    expect(calendarObject.url).toBe(href);
    expect(calendarObject.data).toContain(`UID:${existingUid}`);
    expect(calendarObject.data).not.toMatch(/^UID:\s*$/m);
    expect(calendarObject.etag).toBe(etag);
  });

  it("returns existing uid for alarm-only updates when patch.uid is omitted", async () => {
    stubExisting();
    updateCalendarObject.mockResolvedValue(new Response(null, { status: 204 }));

    const result = await client().updateEvent(href, {
      uid: "",
      timeZone: "Europe/Berlin",
      alarmMinutesBefore: [30],
    });

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.data.uid).toBe(existingUid);

    const calendarObject = updateCalendarObject.mock.calls[0]![0]
      .calendarObject as { data: string; etag?: string };
    expect(calendarObject.data).toContain(`UID:${existingUid}`);
    expect(calendarObject.etag).toBe(etag);
  });

  it("passes etag to updateCalendarObject when the fetched object has one", async () => {
    stubExisting({ etag: '"from-fetch"' });
    updateCalendarObject.mockResolvedValue(new Response(null, { status: 204 }));

    await client().updateEvent(href, {
      uid: existingUid,
      timeZone: "Europe/Berlin",
      title: "Keep etag",
    });

    expect(updateCalendarObject.mock.calls[0]![0].calendarObject.etag).toBe(
      '"from-fetch"',
    );
  });

  it("omits etag when the fetched object has none", async () => {
    fetchCalendarObjects.mockResolvedValue([
      { url: href, data: sampleIcs(existingUid) },
    ]);
    updateCalendarObject.mockResolvedValue(new Response(null, { status: 204 }));

    await client().updateEvent(href, {
      uid: existingUid,
      timeZone: "Europe/Berlin",
      title: "No etag",
    });

    expect(
      updateCalendarObject.mock.calls[0]![0].calendarObject,
    ).not.toHaveProperty("etag");
  });

  it("returns ok:false with HTTP status when updateCalendarObject is non-2xx", async () => {
    stubExisting();
    updateCalendarObject.mockResolvedValue(
      new Response("conflict", { status: 412, statusText: "Precondition Failed" }),
    );

    const result = await client().updateEvent(href, {
      uid: "",
      timeZone: "Europe/Berlin",
      title: "Will fail",
    });

    expect(result).toEqual({
      ok: false,
      error: "CalDAV update failed with HTTP 412",
    });
    if (!result.ok) {
      expect(result.error).not.toMatch(/password|authorization|cookie/i);
    }
  });

  it("returns ok:false for alarm-only updates when CalDAV responds non-2xx", async () => {
    stubExisting();
    updateCalendarObject.mockResolvedValue(new Response(null, { status: 500 }));

    const result = await client().updateEvent(href, {
      uid: "",
      timeZone: "Europe/Berlin",
      alarmMinutesBefore: [15],
    });

    expect(result).toEqual({
      ok: false,
      error: "CalDAV update failed with HTTP 500",
    });
  });

  it("fails clearly when neither patch nor existing event provides a UID", async () => {
    fetchCalendarObjects.mockResolvedValue([]);
    updateCalendarObject.mockResolvedValue(new Response(null, { status: 204 }));

    const result = await client().updateEvent(href, {
      uid: "",
      timeZone: "Europe/Berlin",
      title: "Orphan update",
      start: new Date("2026-03-01T10:00:00Z"),
    });

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error).toMatch(/UID/i);
    expect(updateCalendarObject).not.toHaveBeenCalled();
  });
});
