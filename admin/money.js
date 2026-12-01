const formatter = new Intl.NumberFormat('fr-MA', { maximumFractionDigits: 2 });

export function dhInput(cents) {
  if (cents == null) return '';
  return (Number(cents) / 100).toFixed(2).replace(/\.?0+$/, '');
}

export function toCents(value) {
  const parts = /^(\d+)(?:[.,](\d{1,2}))?$/.exec(value.trim());
  if (!parts) throw new Error('invalid_money');
  const cents = Number(parts[1] + (parts[2] ?? '').padEnd(2, '0'));
  if (!Number.isSafeInteger(cents) || cents > 2147483647) throw new Error('invalid_money');
  return cents;
}

export const money = cents => `${formatter.format(Number(cents) / 100)} DH`;
