let latest = 0
export function createSearch(fetchRows, render) {

  return async function search(query) {
    const request = ++latest
    const rows = await fetchRows(query)
    if (request === latest) render(rows)
    return rows
  }
}
