// Copies labelled for a show and not sold there yet. Mirrors at_show_qty() in the database.
export function heldForShow(showStock, sales, showId) {
  return showStock
    .filter((row) => row.showId === showId)
    .map((row) => {
      const sold = sales
        .filter((sale) => sale.itemId === row.itemId && sale.showId === showId)
        .reduce((sum, sale) => sum + sale.qty, 0);
      return { itemId: row.itemId, qty: Math.max(0, row.qty - sold) };
    })
    .filter((row) => row.qty > 0);
}

/** The show new labels are most likely for: the one being worked, else the next one coming up. */
export function nextShow(shows, currentId, day) {
  if (currentId) return currentId;
  const upcoming = shows.filter((show) => show.date >= day).sort((a, b) => a.date.localeCompare(b.date));
  return upcoming[0]?.id ?? '';
}
