(function (root, factory){
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.CaeCalendarSync = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function(){
  "use strict";

  const AIRPORT_TIMEZONES = {
    DEL:"Asia/Kolkata", BOM:"Asia/Kolkata", AMD:"Asia/Kolkata", MAA:"Asia/Kolkata", HYD:"Asia/Kolkata",
    BLR:"Asia/Kolkata", CCU:"Asia/Kolkata", ATQ:"Asia/Kolkata", COK:"Asia/Kolkata", GOI:"Asia/Kolkata",
    SYD:"Australia/Sydney", MEL:"Australia/Melbourne", BNE:"Australia/Brisbane", PER:"Australia/Perth",
    LHR:"Europe/London", LGW:"Europe/London", CDG:"Europe/Paris", FRA:"Europe/Berlin", AMS:"Europe/Amsterdam",
    DXB:"Asia/Dubai", AUH:"Asia/Dubai", SIN:"Asia/Singapore", BKK:"Asia/Bangkok", HKG:"Asia/Hong_Kong",
    NRT:"Asia/Tokyo", HND:"Asia/Tokyo", JFK:"America/New_York", EWR:"America/New_York", ORD:"America/Chicago",
    IAD:"America/New_York", SFO:"America/Los_Angeles", LAX:"America/Los_Angeles", YYZ:"America/Toronto",
    YVR:"America/Vancouver", MUC:"Europe/Berlin", ZRH:"Europe/Zurich", DOH:"Asia/Qatar"
  };
  const DUTY_LABELS = {
    simulator:"Simulator Recurrent Training", inTransit:"In flight", flight:"Flight", report:"Report", reserve:"Reserve",
    training:"Training", groundTraining:"Test FAA & EASA Regulatories", easaTest:"EASA Regulatories Test",
    meeting:"Meeting", conference:"Conference", medical:"Class 1 Medical", technical:"Technical Stop",
    maintenance:"Aircraft Visit · MRO", layover:"Layover", leave:"Leave", off:"Rest Day"
  };

  function escapeIcs(value){
    return String(value || "").replace(/\\/g, "\\\\").replace(/\r\n|\r|\n/g, "\\n").replace(/;/g, "\\;").replace(/,/g, "\\,");
  }

  function foldIcsLine(line){
    const folded = [];
    let part = "", bytes = 0;
    const encoder = new TextEncoder();
    for (const character of line){
      const size = encoder.encode(character).length;
      if (bytes + size > 73){
        folded.push(part);
        part = " ";
        bytes = 1;
      }
      part += character;
      bytes += size;
    }
    folded.push(part);
    return folded.join("\r\n");
  }

  function dateWithOffset(dateStr, offset){
    const [year, month, day] = dateStr.split("-").map(Number);
    const date = new Date(Date.UTC(year, month - 1, day + (offset || 0)));
    return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, "0")}-${String(date.getUTCDate()).padStart(2, "0")}`;
  }

  function localTimeToUtc(dateStr, timeValue, timezone){
    const match = String(timeValue || "").match(/^(\d{1,2}):(\d{2})(?:\s*([+-]\d+))?/);
    if (!match) return null;
    const date = dateWithOffset(dateStr, Number(match[3] || 0));
    const [year, month, day] = date.split("-").map(Number);
    const target = Date.UTC(year, month - 1, day, Number(match[1]), Number(match[2]));
    let guess = target;
    const formatter = new Intl.DateTimeFormat("en-GB", {
      timeZone: timezone, year:"numeric", month:"2-digit", day:"2-digit", hour:"2-digit", minute:"2-digit", hourCycle:"h23"
    });
    for (let pass = 0; pass < 2; pass++){
      const fields = Object.fromEntries(formatter.formatToParts(new Date(guess)).map(part => [part.type, part.value]));
      const represented = Date.UTC(Number(fields.year), Number(fields.month) - 1, Number(fields.day), Number(fields.hour), Number(fields.minute));
      guess += target - represented;
    }
    return new Date(guess);
  }

  function utcStamp(date){
    return `${date.getUTCFullYear()}${String(date.getUTCMonth() + 1).padStart(2, "0")}${String(date.getUTCDate()).padStart(2, "0")}T${String(date.getUTCHours()).padStart(2, "0")}${String(date.getUTCMinutes()).padStart(2, "0")}00Z`;
  }

  function titleFor(item){
    if (item.type === "flight") return `${item.flightNo || "Flight"} · ${item.dep || ""} → ${item.arr || ""}`.trim();
    if (item.leaveCode === "SL") return "Medical Leave · SL";
    return item.title || (item.leaveCode ? `Leave · ${item.leaveCode}` : (DUTY_LABELS[item.type] || DUTY_LABELS.off));
  }

  function createIcs(schedule, options){
    const settings = options || {};
    const events = [];
    for (const [date, items] of Object.entries(schedule || {}).sort(([a], [b]) => a.localeCompare(b))){
      if (settings.excludeDate && settings.excludeDate(date)) continue;
      (items || []).forEach((item, index) => {
        if (!item || item.type === "suspended" || item.continuation) return;
        const title = titleFor(item);
        const detail = [
          item.note,
          item.type === "flight" && item.aircraft ? `Aircraft: ${item.aircraft}` : "",
          item.queue ? `Queue: ${item.queue}` : "",
          item.duration ? `Duration: ${item.duration}` : ""
        ].filter(Boolean).join("\n");
        const location = item.type === "flight"
          ? [item.dep, item.arr].filter(Boolean).join(" → ")
          : (item.location || (item.hotel && item.hotel.name) || item.reserveLocation || "");
        const uidPart = String(item.flightNo || item.type || "duty").toLowerCase().replace(/[^a-z0-9]+/g, "-");
        const event = {date, item, title, detail, location, uid:`cae-${date}-${uidPart}-${index}@crew-calendar`};

        if (item.type === "flight" && item.depTime && item.arrTime){
          const startZone = AIRPORT_TIMEZONES[item.dep] || "Asia/Kolkata";
          const endZone = AIRPORT_TIMEZONES[item.arr] || startZone;
          const start = localTimeToUtc(date, item.depTime, startZone);
          let end = localTimeToUtc(date, item.arrTime, endZone);
          const arrivalHasOffset = /[+-]\d+/.test(item.arrTime);
          if (start && end && !arrivalHasOffset && end <= start) end = localTimeToUtc(dateWithOffset(date, 1), item.arrTime, endZone);
          if (start && end && end > start){ event.start = start; event.end = end; }
        } else if (item.start && item.end){
          const start = localTimeToUtc(date, item.start, "Asia/Kolkata");
          let end = localTimeToUtc(date, item.end, "Asia/Kolkata");
          if (start && end && end <= start) end = localTimeToUtc(dateWithOffset(date, 1), item.end, "Asia/Kolkata");
          if (start && end && end > start){ event.start = start; event.end = end; }
        }
        events.push(event);
      });
    }

    if (!events.length) return "";
    const stamp = utcStamp(settings.now || new Date());
    const lines = [
      "BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//CAE Crew//Roster Calendar//EN", "CALSCALE:GREGORIAN", "METHOD:PUBLISH",
      "X-WR-CALNAME:CAE Crew Schedule"
    ];
    for (const event of events){
      lines.push("BEGIN:VEVENT", `UID:${event.uid}`, `DTSTAMP:${stamp}`, "SEQUENCE:0", `SUMMARY:${escapeIcs(event.title)}`);
      if (event.start && event.end){
        lines.push(`DTSTART:${utcStamp(event.start)}`, `DTEND:${utcStamp(event.end)}`);
      } else {
        lines.push(`DTSTART;VALUE=DATE:${event.date.replace(/-/g, "")}`, `DTEND;VALUE=DATE:${dateWithOffset(event.date, 1).replace(/-/g, "")}`);
      }
      if (event.location) lines.push(`LOCATION:${escapeIcs(event.location)}`);
      if (event.detail) lines.push(`DESCRIPTION:${escapeIcs(event.detail)}`);
      lines.push("END:VEVENT");
    }
    lines.push("END:VCALENDAR");
    return lines.map(foldIcsLine).join("\r\n") + "\r\n";
  }

  return Object.freeze({createIcs});
});
