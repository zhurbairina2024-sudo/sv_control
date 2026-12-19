// Справочник направлений и пороговые значения аналитики SV Control.

export const DIRECTIONS = [
  { key: 'arai', label: 'Арай', unit: 'kg', unitLabel: 'кг', planLabel: 'Арай кг', factSql: 'weight' },
  { key: 'cheese', label: 'Сыр', unit: 'kzt', unitLabel: '₸', planLabel: 'Сыр', factSql: 'net' },
  { key: 'fish', label: 'Рыба', unit: 'kzt', unitLabel: '₸', planLabel: 'Рыба', factSql: 'net' },
  { key: 'other', label: 'Прочее', unit: 'kzt', unitLabel: '₸', planLabel: 'Прочие продажи', factSql: 'net' },
];

export const DIRECTION_KEYS = DIRECTIONS.map((d) => d.key);
export const DIRECTION_BY_KEY = Object.fromEntries(DIRECTIONS.map((d) => [d.key, d]));
export const DEFAULT_DIRECTION = 'other';

// Деньги считаются в тенге, Арай — в килограммах (план «Арай кг»).
export const MONEY_DIRECTIONS = DIRECTIONS.filter((d) => d.unit === 'kzt').map((d) => d.key);

// Порог «просрочки» дебиторки в днях (по полю «Количество дней»).
export const DEBT_OVERDUE_DAYS = 30;

// Снижение закупок: падение выручки клиента к прошлому месяцу на 30% и более.
export const DECLINE_THRESHOLD = 0.3;

// Падение ассортимента: сокращение числа товарных позиций ТП на 20% и более.
export const ASSORTMENT_DROP_THRESHOLD = 0.2;

// Правила объединения ТП по умолчанию (заданы супервайзером).
export const DEFAULT_GROUPS = [
  {
    name: 'Изюмская Юлия + Лесечко Оксана',
    members: ['Изюмская Юлия Владимировна', 'Лесечко Оксана Николаевна'],
  },
  {
    name: 'Журба Ирина + Нестеренко Оксана',
    members: ['Журба Ирина', 'Нестеренко Оксана'],
  },
];

// Правила отнесения товара к направлению (по подстроке в наименовании).
export const DEFAULT_RULES = [
  { direction: 'arai', pattern: 'арай', priority: 10 },
  { direction: 'cheese', pattern: 'сыр', priority: 20 },
  { direction: 'fish', pattern: 'рыб', priority: 30 },
];
