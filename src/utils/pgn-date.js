const datePattern = /^(?:[0-9]{4}|\?{4})\.(?:[0-9]{2}|\?{2})\.(?:[0-9]{2}|\?{2})$/;
const earliestYear = 1400;

export function pgnDateError(value) {
  if (!datePattern.test(value)) return 'Укажите дату в формате ГГГГ.ММ.ДД.';

  const [yearText, monthText, dayText] = value.split('.');
  const year = yearText === '????' ? null : Number(yearText);
  const month = monthText === '??' ? null : Number(monthText);
  const day = dayText === '??' ? null : Number(dayText);
  const currentYear = new Date().getUTCFullYear();

  if (year !== null && (year < earliestYear || year > currentYear)) {
    return `Укажите год от ${earliestYear} до ${currentYear} или ???? для неизвестного года.`;
  }
  if (month !== null && (month < 1 || month > 12)) return 'Укажите месяц от 01 до 12 или ??.';

  const lastDay = month === null ? 31 : new Date(Date.UTC(year ?? 2000, month, 0)).getUTCDate();
  if (day !== null && (day < 1 || day > lastDay)) return 'Укажите допустимый день месяца или ??.';

  return '';
}
