export function createSearch(fetchRows, render) {
  return async function search(query) {
    const rows = await fetchRows(query)
    render(rows)
    return rows
  }
}
