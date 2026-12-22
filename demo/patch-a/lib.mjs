export function createSearch(fetchRows, render) {
  let latest = 0
  return async function search(query) {
    const request = ++latest
    const rows = await fetchRows(query)
    if (request === latest) render(rows)
    return rows
  }
}
