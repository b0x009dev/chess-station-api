const datePattern = /^(?:[0-9]{4}|\?{4})\.(?:[0-9]{2}|\?{2})\.(?:[0-9]{2}|\?{2})$/;
const earliestYear = 1400;

export function pgnDateError(value) {
  if (!datePattern.test(value)) return 'Use YYYY.MM.DD for the game date.';

  const [yearText, monthText, dayText] = value.split('.');
  const year = yearText === '????' ? null : Number(yearText);
  const month = monthText === '??' ? null : Number(monthText);
  const day = dayText === '??' ? null : Number(dayText);
  const currentYear = new Date().getUTCFullYear();

  if (year !== null && (year < earliestYear || year > currentYear)) {
    return `Enter a year from ${earliestYear} to ${currentYear}, or ???? if unknown.`;
  }
  if (month !== null && (month < 1 || month > 12)) return 'Enter a month from 01 to 12, or ?? if unknown.';

  const lastDay = month === null ? 31 : new Date(Date.UTC(year ?? 2000, month, 0)).getUTCDate();
  if (day !== null && (day < 1 || day > lastDay)) return 'Enter a valid day for this month, or ?? if unknown.';

  return '';
}
