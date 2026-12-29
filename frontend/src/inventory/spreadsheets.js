import {parseCSV} from '../lib/util.js';
import {pricing,priceScenarios} from './pricing.js';
const columns = [
  ['sku', 'Barcode', 'SKU', 'UPC', 'Code', 'ID'],
  ['name', 'Name', 'Product name', 'Product', 'Title', 'Description', 'Item'],
  ['category', 'Category', 'Type', 'Product type', 'Game', 'Cat'],
  ['qty', 'Qty', 'Quantity', 'Count', 'Stock', 'Units'],
  ['cost', 'Buy price (AUD)', 'Cost/Item', 'Wholesale', 'Cost', 'Buy', 'Purchase', 'Purchase price', 'WS'],
  ['market', 'Market (AUD)', 'Market price'],
  ['price', 'Price (AUD)', 'Price', 'Sell', 'Sell price', 'Suggested (AUD)', 'Suggested', 'Suggested price', 'Asking', 'Asking price', 'Retail', 'Retail price'],
];
function priceColumns() {
  return priceScenarios().map(({key,label,price})=>[key,label+' (AUD)',price]);
}
const numericHeader = /(?:\s*\([^)]*\)|\s+aud)$/i;
const normalizeHeader = (header) => String(header ?? '').trim().toLowerCase()
  .replace(numericHeader, '').replace(/[^a-z0-9]+/g, '');
const round = (value, decimals = 2) => Number(value.toFixed(decimals));

export function exportColumns() {
  return [
    ...columns.slice(0, 5).map(([key, label]) => ({ key, label, get: (item) => item[key] })),
    { key: 'totalCost', label: 'Total cost (AUD)', get: (item) => (item.cost == null ? null : round(item.cost * item.qty)) },
    ...priceColumns().flatMap(([key, label, price]) => [
      { key, label, get: price },
      {
        key: key + 'Net',
        label: label.replace(' (AUD)', ' net %'),
        get: (item, fees) =>
          item.cost != null && price(item) > 0
            ? round(pricing(item, fees).net(price(item)) / price(item) * 100, 1)
            : null,
      },
    ]),
    { key: 'set', label: 'Set', get: (item) => item.details?.set },
    { key: 'cardNumber', label: 'Card number', get: (item) => item.details?.number },
    { key: 'grade', label: 'Grade', get: (item) => [item.details?.grader, item.details?.grade].filter(Boolean).join(' ') },
    { key: 'cert', label: 'Cert number', get: (item) => item.details?.cert },
  ];
}

function summaryRows(items, fees) {
  const totalUnits = items.reduce((sum, item) => sum + item.qty, 0);
  const totalCost = items.reduce((sum, item) => sum + (item.cost == null ? 0 : item.cost * item.qty), 0);
  return [
    ['Summary', 'Value'],
    ['Generated', new Date().toLocaleString()],
    ['SKUs', items.length],
    ['Total units', totalUnits],
    ['Total buy cost (AUD)', round(totalCost)],
    [],
    ['Price scenario', 'Units priced', 'Sales value (AUD)', 'Net profit (AUD)', 'Net margin %'],
    ...priceColumns().map(([, label, getPrice]) => {
      let units = 0;
      let sales = 0;
      let profit = 0;
      for (const item of items) {
        const price = getPrice(item);
        if (!(price > 0) || item.cost == null) continue;
        units += item.qty;
        sales += price * item.qty;
        profit += pricing(item, fees).net(price) * item.qty;
      }
      return [label, units, round(sales), round(profit), sales > 0 ? round(profit / sales * 100, 1) : null];
    }),
  ];
}
export const textKeys = new Set(['sku', 'name', 'category']);
export const defaults = { sku: '', category: 'Uncategorized', qty: 0, cost: 0, market: 0, price: 0 };
const normalize = (value) =>
  String(value ?? '')
    .trim()
    .toLowerCase();
export const formulaPrefix = /^\s*[=+\-@\t\r\n]/;
export const identity = (item) =>
  normalize(item.sku)
    ? JSON.stringify(['sku', normalize(item.sku)])
    : JSON.stringify(['name', normalize(item.name), normalize(item.category || defaults.category)]);

export async function readFile(file) {
  if (!/\.xlsx?$/i.test(file.name)) return parseCSV(await file.text());
  const { read,utils } = await import('xlsx');
  const book = read(await file.arrayBuffer(),{type:'array',cellHTML:false});
  const name = book.SheetNames.find(s=>normalize(s)==='inventory') || book.SheetNames[0];
  if(!book.Sheets[name])throw new Error('This file has no inventory sheet.');
  const [firstRow = [],...sheet] = utils.sheet_to_json(book.Sheets[name],{header:1,blankrows:false,defval:'',raw:true});
  const headers = firstRow.map(value=>String(value).trim());
  return {headers, rows:sheet.map(row=>Object.fromEntries(headers.map((header,i)=>[header,row[i]])))};
}

export async function workbook(items,fees,chosen) {
  const {utils,write}=await import('xlsx');
  const book=utils.book_new();
  const inventory=[chosen.map(c=>c.label),...items.map(i=>chosen.map(c=>c.get(i,fees)))];
  utils.book_append_sheet(book,utils.aoa_to_sheet(summaryRows(items,fees)),'Summary');
  utils.book_append_sheet(book,utils.aoa_to_sheet(inventory),'Inventory');
  return write(book,{type:'array',bookType:'xlsx',compression:true});
}

export function parseRows({ headers, rows }) {
  const normalized = headers.map(normalizeHeader);
  const named = normalized.filter(Boolean);
  if (new Set(named).size !== named.length) throw new Error('The file contains duplicate column headers.');
  const mapped = columns.map(([key, ...aliases]) => {
    const index = aliases.map((alias) => normalized.indexOf(normalizeHeader(alias))).find((i) => i >= 0) ?? -1;
    return { key, header: headers[index], label: aliases[0] };
  });
  if (!mapped.find((column) => column.key === 'name').header || !rows.length) {
    throw new Error('The file needs a Name or Product column and at least one item.');
  }

  const inFile = new Set();
  return rows.map((row, index) => {
    const item = {};
    for (const { key, header, label } of mapped) {
      if (!header) continue;
      const value = String(row[header] ?? '').trim();
      if (key === 'name' && !value) throw new Error(`Row ${index + 2} needs a name.`);
      if (textKeys.has(key)) {
        if (value || key === 'sku')
          item[key] = value.startsWith("'") && formulaPrefix.test(value.slice(1)) ? value.slice(1) : value;
        continue;
      }
      if (!value) continue;
      const numeric = value.replace(/^(?:AUD\s*|A?\$\s*)/i, '');
      const decimal = /^(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d+)?$|^\.\d+$/;
      const number = Number(numeric.replaceAll(',', ''));
      if (
        !decimal.test(numeric) ||
        !Number.isFinite(number) ||
        (key === 'qty' && !Number.isSafeInteger(number))
      ) {
        throw new Error(`Row ${index + 2} has an invalid ${label} value.`);
      }
      item[key] = number;
    }
    const key = identity(item);
    if (inFile.has(key)) throw new Error(`Row ${index + 2} duplicates an earlier item.`);
    inFile.add(key);
    return item;
  });
}

