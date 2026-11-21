// Lift-time maths. Pure: every function takes the instant it needs, none reads the clock.
// Lift times are entered in US Eastern (ET) because embargoes are published on the market clock.
export const ET = 'America/New_York';

const dtf = (tz) => new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' });
const dtfCache = new Map();
function parts(ms, tz) {
  if (!dtfCache.has(tz)) dtfCache.set(tz, dtf(tz));
  const o = {};
  for (const p of dtfCache.get(tz).formatToParts(new Date(ms))) o[p.type] = Number(p.value);
  return o;
}

// Minutes east of UTC for `tz` at the instant `ms` (ET: -300 in winter, -240 in summer).
export function offsetMin(ms, tz = ET) {
  const p = parts(ms, tz);
  return Math.round((Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) - Math.floor(ms / 1000) * 1000) / 60000);
}

// '2026-11-20' + '16:00' (wall clock in ET) -> ISO UTC string. Throws on garbage.
// Times that do not exist (spring-forward gap) or exist twice (fall-back) resolve to the later offset check below.
export function etToUtcIso(date, time, tz = ET) {
  const d = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date || '');
  const t = /^(\d{1,2}):(\d{2})$/.exec(time || '');
  if (!d || !t) throw new Error('Enter a date (YYYY-MM-DD) and a time (HH:MM).');
  const [y, mo, da, h, mi] = [+d[1], +d[2], +d[3], +t[1], +t[2]];
  if (mo < 1 || mo > 12 || da < 1 || da > 31 || h > 23 || mi > 59) throw new Error('That date or time does not exist.');
  const guess = Date.UTC(y, mo - 1, da, h, mi);
  let ms = guess - offsetMin(guess, tz) * 60000;
  const off2 = offsetMin(ms, tz);
  ms = guess - off2 * 60000; // second pass settles the DST edge
  return new Date(ms).toISOString();
}

// Short zone name for an instant: "EST", "EDT", "GMT+8".
export function zoneName(ms, tz) {
  const p = new Intl.DateTimeFormat('en-US', { timeZone: tz, timeZoneName: 'short' }).formatToParts(new Date(ms));
  return (p.find((x) => x.type === 'timeZoneName') || {}).value || '';
}

// "today 16:00 EST" / "tomorrow 16:00 EST" when the instant's calendar day in `tz` is the same / next day as `nowMs`'s
// in that zone; otherwise "Fri 20 Nov 16:00 EST". Each zone counts its own calendar day.
const dayNo = (ms, tz) => { const p = parts(ms, tz); return Date.UTC(p.year, p.month - 1, p.day) / 86400000; };
export function fmt(iso, tz, nowMs = Date.now()) {
  const ms = Date.parse(iso);
  const gap = dayNo(ms, tz) - dayNo(nowMs, tz);
  const word = gap === 0 ? 'today' : gap === 1 ? 'tomorrow' : '';
  const opts = word ? { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' } : { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' };
  const d = new Intl.DateTimeFormat('en-GB', { timeZone: tz, ...opts }).format(new Date(ms));
  return `${word} ${d.replace(',', '')} ${zoneName(ms, tz)}`.trim().replace(/\s+/g, ' ');
}
export const fmtEt = (iso, nowMs) => fmt(iso, ET, nowMs);
export const fmtLocal = (iso, tz, nowMs) => fmt(iso, tz || Intl.DateTimeFormat().resolvedOptions().timeZone, nowMs);
export const hhmmEt = (iso) => {
  const p = parts(Date.parse(iso), ET);
  return `${String(p.hour).padStart(2, '0')}:${String(p.minute).padStart(2, '0')}`;
};

export const isLifted = (liftAtIso, nowMs) => nowMs >= Date.parse(liftAtIso);

// Remaining time as "2d 03:04:05" / "00:59:12". Negative -> "00:00:00".
export function countdown(liftAtIso, nowMs) {
  let s = Math.max(0, Math.ceil((Date.parse(liftAtIso) - nowMs) / 1000));
  const d = Math.floor(s / 86400); s -= d * 86400;
  const h = Math.floor(s / 3600); s -= h * 3600;
  const m = Math.floor(s / 60); s -= m * 60;
  const pad = (n) => String(n).padStart(2, '0');
  return `${d ? d + 'd ' : ''}${pad(h)}:${pad(m)}:${pad(s)}`;
}

// For the date/time inputs of an existing lift time.
export const etDateInput = (iso) => {
  const p = parts(Date.parse(iso), ET);
  return `${p.year}-${String(p.month).padStart(2, '0')}-${String(p.day).padStart(2, '0')}`;
};
