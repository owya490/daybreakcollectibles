// Run in the Taobao "bought items" page (buyertrade.taobao.com/trade/itemlist/list_bought_items.htm)
// after searching for 纸牌屋 / Cardhouse. Run once per page; it returns plain fields only, because the
// browser tool blocks output containing cookies or query strings. Collect every page, then dedupe.
//
// Taobao paginates by item rows, so one large order can span several pages; the lineIndex is the
// row position within the order on that page, so dedupe on orderId + item title + variant + price.
(() => {
  const txt = (el) => (el ? el.innerText.trim() : '');
  const bg = (el) => {
    const m = el && getComputedStyle(el).backgroundImage.match(/url\("?(.*?)"?\)/);
    return m ? m[1] : '';
  };
  const full = (u) => u.replace(/^\/\//, 'https://').replace(/(\.(jpg|png|jpeg|webp))_.*$/i, '$1').split('?')[0];
  const out = [];
  document.querySelectorAll('.trade-container').forEach((order) => {
    const orderId = (txt(order.querySelector('[class*="shopInfoOrderId"]')).match(/\d{15,}/) || [''])[0];
    const orderDate = (txt(order.querySelector('[class*="shopInfoOrderTime"]')).match(/\d{4}-\d{2}-\d{2}/) || [''])[0];
    const orderStatus = txt(order.querySelector('[class*="shopInfoStatus"]'));
    const rows = [...order.querySelectorAll('[class*="quantity--"]')].map((q) => q.closest('tr, [class*="itemRow"], [class*="item--"]') || q.parentElement.parentElement);
    rows.forEach((row, lineIndex) => {
      const imgEl = [...row.querySelectorAll('*')].find((e) => /alicdn\.com/.test(getComputedStyle(e).backgroundImage)) || row.querySelector('img');
      const imageUrl = full(imgEl ? (imgEl.src || bg(imgEl)) : '');
      const clamp = [...row.querySelectorAll('[class*="trade-clamp-wrap"]')].map(txt);
      out.push({
        orderId, orderDate, orderStatus, lineIndex,
        qty: (txt(row.querySelector('[class*="quantity--"]')).match(/\d+/) || ['1'])[0],
        prices: [...row.querySelectorAll('[class*="trade-price-integer"]')].map((p) => txt(p) + (txt(p.nextElementSibling).startsWith('.') ? txt(p.nextElementSibling) : '')),
        lines: clamp,
        variantRaw: clamp.find((t) => /border|edition|边框|款|色/i.test(t)) || '',
        imagePath: imageUrl.replace(/^https:\/\/img\.alicdn\.com\//, ''),
        imageUrl,
      });
    });
  });
  window.__guards = (window.__guards || []).concat(out);
  return `${out.length} rows on this page, ${window.__guards.length} collected so far`;
})();
