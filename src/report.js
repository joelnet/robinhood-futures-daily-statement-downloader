import { readdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { parseStatement } from './pdf-parser.js';

export async function generateReport(downloadsDir, csvPath) {
  const files = (await readdir(downloadsDir))
    .filter(f => f.endsWith('.pdf'))
    .sort();

  if (files.length === 0) {
    console.log('No PDF files found in', downloadsDir);
    return;
  }

  console.log(`Parsing ${files.length} statements...`);

  // Parse all PDFs
  const statements = [];
  for (const file of files) {
    const result = await parseStatement(join(downloadsDir, file));
    statements.push(result);
  }

  // Aggregate per contract symbol
  const contracts = new Map();

  for (const stmt of statements) {
    const ensure = (symbol, description) => {
      if (!contracts.has(symbol)) {
        contracts.set(symbol, {
          symbol, description,
          grossPnL: 0, totalFees: 0,
          resolved: false, resolvedDate: null,
        });
      }
      const c = contracts.get(symbol);
      if (description && description.length > (c.description || '').length) {
        c.description = description;
      }
      return c;
    };

    // P&L from Purchase and Sale Summary (position closed)
    for (const ps of stmt.purchaseSaleSummary) {
      const c = ensure(ps.symbol, ps.description);
      c.grossPnL += ps.grossPnL;
      if (!c.resolved) {
        c.resolved = true;
        c.resolvedDate = ps.tradeDate || stmt.date;
      }
    }

    // Fees from Trade Confirmation Summary
    for (const ts of stmt.tradeSummary) {
      const c = ensure(ts.symbol, ts.description);
      c.totalFees += ts.totalFees;
    }

    // Check for Final Settlement in trades
    for (const trade of stmt.trades) {
      const c = ensure(trade.symbol, trade.description);
      if (trade.tradeType === 'Final Settlement') {
        c.resolved = true;
        c.resolvedDate = trade.tradeDate || stmt.date;
      }
    }
  }

  // Filter to settled contracts with activity
  const closed = [...contracts.values()].filter(c => c.resolved && (c.grossPnL !== 0 || c.totalFees !== 0));
  const skipped = contracts.size - closed.length;

  // Sort by symbol
  const sorted = closed.sort((a, b) => a.symbol.localeCompare(b.symbol));

  // Print report
  console.log('');
  console.log('='.repeat(120));
  console.log('P&L Report');
  console.log('='.repeat(120));
  console.log('');

  const header = [
    'Symbol'.padEnd(20),
    'Description'.padEnd(45),
    'Gross P&L'.padStart(12),
    'Fees'.padStart(10),
    'Net P&L'.padStart(12),
    'Status'.padEnd(12),
  ].join(' ');
  console.log(header);
  console.log('-'.repeat(120));

  let totalGrossPnL = 0;
  let totalFees = 0;

  for (const c of sorted) {
    const netPnL = c.grossPnL + c.totalFees;
    totalGrossPnL += c.grossPnL;
    totalFees += c.totalFees;

    const status = c.resolved ? `Settled ${c.resolvedDate || ''}` : 'Open';
    const row = [
      c.symbol.padEnd(20),
      (c.description || '').slice(0, 45).padEnd(45),
      c.grossPnL.toFixed(2).padStart(12),
      c.totalFees.toFixed(2).padStart(10),
      netPnL.toFixed(2).padStart(12),
      status.padEnd(12),
    ].join(' ');
    console.log(row);
  }

  console.log('-'.repeat(120));
  const totalNet = totalGrossPnL + totalFees;
  const totalsRow = [
    'TOTAL'.padEnd(20),
    ''.padEnd(45),
    totalGrossPnL.toFixed(2).padStart(12),
    totalFees.toFixed(2).padStart(10),
    totalNet.toFixed(2).padStart(12),
    ''.padEnd(12),
  ].join(' ');
  console.log(totalsRow);
  console.log('');

  // Account summary totals for cross-check
  const acctTotalPnL = statements.reduce((s, st) => s + (st.accountSummary.grossPnL || 0), 0);
  const acctTotalFees = statements.reduce((s, st) => s + (st.accountSummary.totalFees || 0), 0);
  console.log(`Cross-check (account summaries): Gross P&L = ${acctTotalPnL.toFixed(2)}, Fees = ${acctTotalFees.toFixed(2)}, Net = ${(acctTotalPnL + acctTotalFees).toFixed(2)}`);

  // Open positions from the most recent statement
  const latestStmt = statements.slice().sort((a, b) => (a.date || '').localeCompare(b.date || '')).at(-1);
  const openPositions = (latestStmt?.openPositionSummary || []).slice().sort((a, b) => a.symbol.localeCompare(b.symbol));

  if (openPositions.length > 0) {
    console.log('');
    console.log('='.repeat(120));
    console.log('Open Positions');
    console.log('='.repeat(120));
    console.log('');

    const opHeader = [
      'Symbol'.padEnd(20),
      'Side'.padEnd(6),
      'Description'.padEnd(40),
      'Qty'.padStart(6),
      'Avg Price'.padStart(10),
      'Mkt Value'.padStart(12),
      'Unrealized P&L'.padStart(15),
    ].join(' ');
    console.log(opHeader);
    console.log('-'.repeat(120));

    let totalMktValue = 0;
    let totalUnrealizedPnL = 0;

    for (const pos of openPositions) {
      totalMktValue += pos.marketValue;
      totalUnrealizedPnL += pos.unrealizedPnL;

      const row = [
        pos.symbol.padEnd(20),
        pos.subtype.padEnd(6),
        (pos.description || '').slice(0, 40).padEnd(40),
        pos.qty.toFixed(0).padStart(6),
        pos.avgPrice.toFixed(2).padStart(10),
        pos.marketValue.toFixed(2).padStart(12),
        pos.unrealizedPnL.toFixed(2).padStart(15),
      ].join(' ');
      console.log(row);
    }

    console.log('-'.repeat(120));
    const opTotalsRow = [
      'TOTAL'.padEnd(20),
      ''.padEnd(6),
      ''.padEnd(40),
      ''.padStart(6),
      ''.padStart(10),
      totalMktValue.toFixed(2).padStart(12),
      totalUnrealizedPnL.toFixed(2).padStart(15),
    ].join(' ');
    console.log(opTotalsRow);
    console.log('');
  }

  // CSV output
  if (csvPath) {
    const csvRows = [
      ['Symbol', 'Description', 'Gross P&L', 'Fees', 'Net P&L', 'Status'].join(','),
    ];
    for (const c of sorted) {
      const netPnL = c.grossPnL + c.totalFees;
      const status = c.resolved ? `Settled ${c.resolvedDate || ''}` : 'Open';
      csvRows.push([
        c.symbol,
        `"${(c.description || '').replace(/"/g, '""')}"`,
        c.grossPnL.toFixed(2),
        c.totalFees.toFixed(2),
        netPnL.toFixed(2),
        status,
      ].join(','));
    }
    csvRows.push(['TOTAL', '', totalGrossPnL.toFixed(2), totalFees.toFixed(2), totalNet.toFixed(2), ''].join(','));
    await writeFile(csvPath, csvRows.join('\n') + '\n');
    console.log(`CSV written to ${csvPath}`);
  }
}
