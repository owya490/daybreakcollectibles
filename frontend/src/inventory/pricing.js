const aud = new Intl.NumberFormat('en-AU', { style: 'currency', currency: 'AUD' });
export const money = (n) => (n == null ? '—' : aud.format(n));

function sellingCosts(fees) {
  let fixed = 0,
    rate = 0;
  for (const fee of fees) {
    if (fee.unit === '%') rate += Number(fee.value) / 100;
    else fixed += Number(fee.value);
  }
  return { fixed, rate };
}

export function pricing(item, fees) {
  const { fixed, rate } = sellingCosts(fees);
  const net = (price) => (price && item.cost != null ? price * (1 - rate) - item.cost - fixed : null);
  return { landed: item.cost, net };
}

export function targetPrice(cost, fees, target, markup) {
  const { fixed, rate } = sellingCosts(fees);
  const divisor = 1 - rate - (markup ? 0 : target / 100);
  if (divisor <= 0) return null;
  const price = (cost * (markup ? 1 + target / 100 : 1) + fixed) / divisor;
  return Math.ceil(price * 100 - 1e-8) / 100;
}

export function priceScenarios() {
  return [
    { key: 'market', label: 'Market', price: (item) => item.market },
    { key: 'price', label: 'Price', price: (item) => item.price },
  ];
}
