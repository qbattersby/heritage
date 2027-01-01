/* Heritage. AGPL-3.0-only. */
// Quote every field, including embedded line breaks. Neutralize formula
// prefixes even when hidden behind spaces, control or format characters.
export function csvText(rows: (string | number)[][]): string {
  const quote = (value: string | number) => {
    const text = String(value);
    const protect = /^[\s\p{Cc}\p{Cf}]*[=+@\-＝＋＠－]|^[\t\r\n]/u.test(text);
    return '"' + (protect ? "'" : '') + text.replaceAll('"', '""') + '"';
  };
  return '\uFEFF' + rows.map(row => row.map(quote).join(',')).join('\r\n') + '\r\n';
}

export function exportCsv(filename: string, rows: (string | number)[][]): void {
  const link = document.createElement('a');
  link.href = URL.createObjectURL(new Blob([csvText(rows)], { type: 'text/csv;charset=utf-8' }));
  link.download = filename;
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(link.href), 10000);
}
