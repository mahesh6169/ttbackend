// Ad dates (feature 1017). An ad is booked for whole calendar days on the Sydney clock, for
// every state: it starts at the beginning of its start day and ends at the end of its end day.
import dateFnsTz from 'date-fns-tz';
import { AD_TIMEZONE } from '../../models/bannerAds/bannerEnum.js';

const { zonedTimeToUtc, formatInTimeZone } = dateFnsTz;

const DAY = /^(\d{4})-(\d{2})-(\d{2})$/;

// True for a real calendar day written "YYYY-MM-DD" (so 2026-02-30 is refused).
export const isDay = (value) => {
  if (typeof value !== 'string') return false;
  const m = DAY.exec(value);
  if (!m) return false;
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  return d.getUTCFullYear() === Number(m[1]) && d.getUTCMonth() === Number(m[2]) - 1 && d.getUTCDate() === Number(m[3]);
};

export const startOfDay = (day) => zonedTimeToUtc(`${day}T00:00:00.000`, AD_TIMEZONE);
export const endOfDay = (day) => zonedTimeToUtc(`${day}T23:59:59.999`, AD_TIMEZONE);

// The calendar day a moment falls on, on the Sydney clock.
export const dayOf = (date) => formatInTimeZone(date, AD_TIMEZONE, 'yyyy-MM-dd');
export const today = (now = new Date()) => dayOf(now);

// "1 Nov 2026"
export const niceDay = (day) => formatInTimeZone(startOfDay(day), AD_TIMEZONE, 'd MMM yyyy');

// Paused / Ended / Upcoming / Running, from the status and the dates.
export const adLabel = (ad, now = new Date()) => {
  if (ad.status === 'ended' || now > new Date(ad.schedule.endAt)) return 'ended';
  if (ad.status === 'paused') return 'paused';
  if (now < new Date(ad.schedule.startAt)) return 'upcoming';
  return 'running';
};

// Whole days from today until the ad's last day (0 = ends today).
export const daysLeft = (ad, now = new Date()) =>
  Math.round((startOfDay(ad.schedule.endDate) - startOfDay(today(now))) / 86400000);
