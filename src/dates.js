import { config } from './config.js';

const TZ = config.timezone;

/** التاريخ الحالي في المنطقة الزمنية المضبوطة بصيغة YYYY-MM-DD */
export function todayISO(date = new Date()) {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: TZ,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(date);
}

export function nowLabel(date = new Date()) {
  return new Intl.DateTimeFormat('ar', {
    timeZone: TZ,
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    numberingSystem: 'latn',
  }).format(date);
}

export function formatDate(iso) {
  const [y, m, d] = iso.split('-').map(Number);
  const date = new Date(Date.UTC(y, m - 1, d, 12));
  const label = new Intl.DateTimeFormat('ar', {
    timeZone: 'UTC',
    weekday: 'short',
    day: 'numeric',
    month: 'long',
    numberingSystem: 'latn',
  }).format(date);
  const today = todayISO();
  if (iso === today) return `اليوم (${label})`;
  if (iso === shiftDays(today, -1)) return `أمس (${label})`;
  return `${label} ${y}`;
}

export function shiftDays(iso, days) {
  const [y, m, d] = iso.split('-').map(Number);
  const date = new Date(Date.UTC(y, m - 1, d));
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

/** نطاقات التقارير — كلها شاملة للطرفين */
export function range(period) {
  const today = todayISO();
  switch (period) {
    case 'today':
      return { from: today, to: today, label: 'اليوم' };
    case 'yesterday': {
      const y = shiftDays(today, -1);
      return { from: y, to: y, label: 'أمس' };
    }
    case 'week':
      return { from: shiftDays(today, -6), to: today, label: 'آخر 7 أيام' };
    case 'month':
      return { from: today.slice(0, 8) + '01', to: today, label: 'الشهر الحالي' };
    case 'prev_month': {
      const [y, m] = today.split('-').map(Number);
      const py = m === 1 ? y - 1 : y;
      const pm = m === 1 ? 12 : m - 1;
      const pad = String(pm).padStart(2, '0');
      const lastDay = new Date(Date.UTC(py, pm, 0)).getUTCDate();
      return {
        from: `${py}-${pad}-01`,
        to: `${py}-${pad}-${lastDay}`,
        label: 'الشهر الماضي',
      };
    }
    case 'year':
      return { from: today.slice(0, 4) + '-01-01', to: today, label: 'هذه السنة' };
    case 'all':
      return { from: '0000-01-01', to: '9999-12-31', label: 'كل العمليات' };
    default:
      return range('month');
  }
}

/** يتحقق من صيغة تاريخ يدخلها المستخدم أثناء التعديل */
export function parseUserDate(input) {
  const text = input.trim();
  const today = todayISO();
  if (/^اليوم$/i.test(text)) return today;
  if (/^أمس|امس$/i.test(text)) return shiftDays(today, -1);
  const iso = text.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
  if (iso) {
    const [, y, m, d] = iso;
    return `${y}-${m.padStart(2, '0')}-${d.padStart(2, '0')}`;
  }
  const dmy = text.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/);
  if (dmy) {
    const [, d, m, y] = dmy;
    return `${y}-${m.padStart(2, '0')}-${d.padStart(2, '0')}`;
  }
  return null;
}
