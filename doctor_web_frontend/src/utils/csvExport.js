/**
 * Hardened CSV Export Utility
 * - Neutralizes spreadsheet formula injection (=, +, -, @, tab, CR)
 * - Uses Blob + URL.createObjectURL (prevents `#` URI truncation bugs)
 */

const FORMULA_PREFIXES = ['=', '+', '-', '@', '\t', '\r']

export function sanitizeCsvCell(rawValue) {
  let str = rawValue == null ? '' : String(rawValue)
  if (str.length > 0 && FORMULA_PREFIXES.includes(str[0])) {
    str = `'${str}`
  }
  const escaped = str.replace(/"/g, '""')
  if (/[",\n\r]/.test(escaped)) {
    return `"${escaped}"`
  }
  return escaped
}

export function downloadCsvBlob(filename, headers, rows) {
  const headerLine = headers.map(sanitizeCsvCell).join(',')
  const bodyLines = rows.map((row) => row.map(sanitizeCsvCell).join(','))
  const csvText = '\uFEFF' + [headerLine, ...bodyLines].join('\r\n')
  const blob = new Blob([csvText], { type: 'text/csv;charset=utf-8;' })
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.setAttribute('href', url)
  link.setAttribute('download', filename)
  document.body.appendChild(link)
  link.click()
  document.body.removeChild(link)
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}
