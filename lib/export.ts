// 导出工具：CSV / Excel(兼容)
// 无需额外依赖：CSV 为标准格式；Excel 采用 .xls(HTML 表格) 方式，Excel/WPS 可直接打开

export type ExportRow = {
  title: string;
  category: string;
  tags: string[];
};

// 转义 CSV 单元格（处理逗号、引号、换行）
function escapeCsvCell(value: string): string {
  const str = value ?? '';
  if (/[",\n\r]/.test(str)) {
    return '"' + str.replace(/"/g, '""') + '"';
  }
  return str;
}

// 生成 CSV 文本。Etsy 最多 13 个标签，这里固定展开为 Tag 1..13 列，方便批量导入
export function buildCsv(rows: ExportRow[]): string {
  const maxTags = 13;
  const header = ['Title', 'Category'];
  for (let i = 1; i <= maxTags; i++) header.push(`Tag ${i}`);

  const lines: string[] = [];
  lines.push(header.map(escapeCsvCell).join(','));

  for (const row of rows) {
    const cells = [row.title, row.category];
    for (let i = 0; i < maxTags; i++) {
      cells.push(row.tags[i] ?? '');
    }
    lines.push(cells.map(escapeCsvCell).join(','));
  }

  // 加 BOM，保证 Excel 打开中文不乱码
  return '\uFEFF' + lines.join('\r\n');
}

// 生成 Excel 可打开的 .xls（HTML 表格格式）
export function buildExcelHtml(rows: ExportRow[]): string {
  const maxTags = 13;
  const headCells: string[] = ['Title', 'Category'];
  for (let i = 1; i <= maxTags; i++) headCells.push(`Tag ${i}`);

  const thead =
    '<tr>' +
    headCells
      .map(
        (h) =>
          `<th style="background:#2563eb;color:#fff;border:1px solid #ccc;padding:6px;text-align:left;">${escapeHtml(
            h
          )}</th>`
      )
      .join('') +
    '</tr>';

  const tbody = rows
    .map((row) => {
      const cells: string[] = [row.title, row.category];
      for (let i = 0; i < maxTags; i++) cells.push(row.tags[i] ?? '');
      return (
        '<tr>' +
        cells
          .map(
            (c) =>
              `<td style="border:1px solid #ccc;padding:6px;">${escapeHtml(c)}</td>`
          )
          .join('') +
        '</tr>'
      );
    })
    .join('');

  return `<html xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:x="urn:schemas-microsoft-com:office:excel">
<head><meta charset="utf-8" />
<!--[if gte mso 9]><xml><x:ExcelWorkbook><x:ExcelWorksheets><x:ExcelWorksheet>
<x:Name>Etsy Tags</x:Name><x:WorksheetOptions><x:DisplayGridlines/></x:WorksheetOptions>
</x:ExcelWorksheet></x:ExcelWorksheets></x:ExcelWorkbook></xml><![endif]-->
</head>
<body><table>${thead}${tbody}</table></body></html>`;
}

function escapeHtml(value: string): string {
  return (value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

// 触发浏览器下载
export function downloadFile(
  content: string,
  filename: string,
  mime: string
): void {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

function dateStamp(): string {
  const d = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(
    d.getHours()
  )}${pad(d.getMinutes())}`;
}

export function exportCsv(rows: ExportRow[]): void {
  downloadFile(
    buildCsv(rows),
    `etsy-tags-${dateStamp()}.csv`,
    'text/csv;charset=utf-8;'
  );
}

export function exportExcel(rows: ExportRow[]): void {
  downloadFile(
    buildExcelHtml(rows),
    `etsy-tags-${dateStamp()}.xls`,
    'application/vnd.ms-excel;charset=utf-8;'
  );
}
