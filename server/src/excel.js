import ExcelJS from 'exceljs';

/**
 * Invia un file .xlsx in streaming.
 * columns: [{header, key, width, text}] — text: true forza il formato Testo
 * (indispensabile per i codici: altrimenti Excel trasforma 012345 in 12345).
 */
export async function sendXlsx(res, filename, sheets) {
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('Content-Disposition', `attachment; filename="${filename.replace(/[^\w.-]/g, '_')}"`);
  const wb = new ExcelJS.stream.xlsx.WorkbookWriter({ stream: res, useStyles: true, useSharedStrings: false });
  wb.creator = 'NetworkPro Game Brain';
  wb.created = new Date();
  for (const { name, columns, rows } of sheets) {
    const ws = wb.addWorksheet(name.slice(0, 31), { views: [{ state: 'frozen', ySplit: 1 }] });
    ws.columns = columns.map((c) => ({ header: c.header, key: c.key, width: c.width ?? 16, style: c.text ? { numFmt: '@' } : {} }));
    ws.getRow(1).font = { bold: true };
    ws.getRow(1).commit();
    for (const r of rows) {
      const values = {};
      for (const c of columns) values[c.key] = c.text && r[c.key] != null ? String(r[c.key]) : r[c.key] ?? '';
      ws.addRow(values).commit();
    }
    ws.commit();
  }
  await wb.commit();
}
