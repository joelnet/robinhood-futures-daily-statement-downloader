let PDFParser;

const SECTION_HEADERS = [
  'Daily Trade Confirmations',
  'Trade Confirmation Summary',
  'Purchase and Sale Summary',
  'Purchase and Sale',
  'Journal Entries',
  'Open Position Summary',
  'Open Positions',
  'Margin Calls',
  'Account Summary',
];

// Column x-positions for each section (from PDF analysis)
const TRADE_COLUMNS = {
  tradeDate: 2.774,
  at: 5.455,
  qtyLong: 6.702,
  qtyShort: 8.98,
  subtype: 11.455,
  symbol: 13.827,
  exchange: 22.341,
  expDate: 25.388,
  tradePrice: 27.953,
  currency: 30.999,
  tradeType: 34.084,
  description: 37.728,
};

const TRADE_SUMMARY_COLUMNS = {
  tradeDate: 2.774,
  at: 4.920,
  totalQtyLong: 6.168,
  totalQtyShort: 8.525,
  subtype: 10.951,
  avgPrice: 13.322,
  symbol: 18.291,
  description: 22.463,
  contractYear: 28.386,
  exchange: 31.288,
  expDate: 34.334,
  commission: 36.256,
  exchangeFees: 39.303,
  nfaFees: 42.125,
  totalFees: 43.822,
  currency: 47.319,
};

const PS_SUMMARY_COLUMNS = {
  tradeDate: 2.774,
  at: 5.544,
  totalQtyLong: 6.791,
  totalQtyShort: 10.369,
  subtype: 14.152,
  symbol: 16.524,
  contractYear: 20.696,
  exchange: 25.203,
  expDate: 28.250,
  grossPnL: 30.915,
  currency: 34.187,
  description: 37.362,
};

const OPEN_POS_SUMMARY_COLUMNS = {
  asOfDate: 2.77,
  at: 5.11,
  symbol: 6.36,
  contractYearMonth: 10.53,
  exchange: 14.30,
  expDate: 17.35,
  totalLong: 19.57,
  totalShort: 21.78,
  subtype: 24.16,
  avgLongPrice: 26.53,
  avgShortPrice: 29.58,
  unrealizedPnL: 31.50,
  marketValue: 35.09,
  currency: 38.36,
  description: 41.19,
};

async function loadPdf(filePath) {
  if (!PDFParser) {
    // Suppress pdf2json's noisy warnings during module init
    const origLog = console.log;
    const origWarn = console.warn;
    console.log = (...args) => { if (!String(args[0]).startsWith('Warning:')) origLog(...args); };
    console.warn = () => {};
    PDFParser = (await import('pdf2json')).default;
    console.log = origLog;
    console.warn = origWarn;
  }
  return new Promise((resolve, reject) => {
    const parser = new PDFParser(null, true);
    parser.on('pdfParser_dataReady', resolve);
    parser.on('pdfParser_dataError', reject);
    parser.loadPDF(filePath);
  });
}

function flattenTexts(pdfData) {
  const elements = [];
  for (let p = 0; p < pdfData.Pages.length; p++) {
    for (const text of pdfData.Pages[p].Texts) {
      const content = text.R.map(r => decodeURIComponent(r.T)).join('').trim();
      if (!content) continue;
      const bold = text.R[0]?.TS?.[2] === 1;
      const fontSize = text.R[0]?.TS?.[1];
      elements.push({ page: p, x: text.x, y: text.y, bold, fontSize, text: content });
    }
  }
  elements.sort((a, b) => a.page - b.page || a.y - b.y || a.x - b.x);
  return elements;
}

function identifySections(elements) {
  const sections = {};
  const boundaries = [];

  for (let i = 0; i < elements.length; i++) {
    const el = elements[i];
    if (el.bold && el.fontSize === 12) {
      const match = SECTION_HEADERS.find(h => el.text.startsWith(h));
      if (match) {
        boundaries.push({ name: match, index: i });
      }
    }
  }

  for (let i = 0; i < boundaries.length; i++) {
    const start = boundaries[i].index + 1;
    const end = i + 1 < boundaries.length ? boundaries[i + 1].index : elements.length;
    const name = boundaries[i].name;
    if (!sections[name]) {
      sections[name] = [];
    }
    sections[name].push(...elements.slice(start, end));
  }

  return sections;
}

function groupIntoRows(elements) {
  if (elements.length === 0) return [];

  const rows = [];
  let currentRow = [elements[0]];

  for (let i = 1; i < elements.length; i++) {
    const gap = elements[i].y - elements[i - 1].y;
    const pageDiff = elements[i].page - elements[i - 1].page;
    if (pageDiff > 0 || gap > 0.8) {
      rows.push(currentRow);
      currentRow = [];
    }
    currentRow.push(elements[i]);
  }
  if (currentRow.length > 0) rows.push(currentRow);

  return rows;
}

function snapToColumn(x, columns) {
  let bestCol = null;
  let bestDist = Infinity;
  for (const [name, colX] of Object.entries(columns)) {
    const dist = Math.abs(x - colX);
    if (dist < bestDist) {
      bestDist = dist;
      bestCol = name;
    }
  }
  return bestDist < 4.0 ? bestCol : null;
}

function extractRowData(row, columns) {
  const data = {};
  for (const el of row) {
    const col = snapToColumn(el.x, columns);
    if (!col) continue;
    if (data[col]) {
      data[col] = data[col] + ' ' + el.text;
    } else {
      data[col] = el.text;
    }
  }
  // Clean up split dates like "2026-03- 06" → "2026-03-06"
  for (const key of Object.keys(data)) {
    data[key] = data[key].replace(/(\d{4}-\d{2}-)\s+(\d{2})/, '$1$2');
    data[key] = data[key].replace(/(\d{4}-)\s+(\d{2}-\d{2})/, '$1$2');
    data[key] = data[key].trim();
  }
  return data;
}

function isHeaderRow(row) {
  const text = row.map(el => el.text).join(' ');
  return row.some(el => el.bold && el.fontSize === 9) &&
    (text.includes('Trade') || text.includes('Date') || text.includes('AT') ||
     text.includes('Qty') || text.includes('Symbol') || text.includes('Currency'));
}

function parseSection(elements, columns) {
  const rows = groupIntoRows(elements);
  const dataRows = [];
  for (const row of rows) {
    if (isHeaderRow(row)) continue;
    const data = extractRowData(row, columns);
    // Skip rows with no meaningful data
    if (Object.keys(data).length < 2) continue;
    dataRows.push(data);
  }
  return dataRows;
}

function parseTrades(elements) {
  const rows = parseSection(elements, TRADE_COLUMNS);
  return rows.map(r => ({
    tradeDate: r.tradeDate || '',
    qty: parseFloat(r.qtyLong || '0'),
    qtyShort: parseFloat(r.qtyShort || '0'),
    subtype: r.subtype || '',
    symbol: r.symbol || '',
    tradePrice: parseFloat(r.tradePrice || '0'),
    tradeType: (r.tradeType || '').replace(/\s+/g, ' ').trim(),
    description: (r.description || '').replace(/\s+/g, ' ').trim(),
  })).filter(t => t.symbol);
}

function parseTradeSummary(elements) {
  const rows = parseSection(elements, TRADE_SUMMARY_COLUMNS);
  return rows.map(r => ({
    tradeDate: r.tradeDate || '',
    symbol: r.symbol || '',
    subtype: r.subtype || '',
    totalQty: parseFloat(r.totalQtyLong || '0'),
    avgPrice: parseFloat(r.avgPrice || '0'),
    commission: parseFloat(r.commission || '0'),
    exchangeFees: parseFloat(r.exchangeFees || '0'),
    nfaFees: parseFloat(r.nfaFees || '0'),
    totalFees: parseFloat(r.totalFees || '0'),
    description: (r.description || '').replace(/\s+/g, ' ').trim(),
  })).filter(t => t.symbol);
}

function parsePurchaseSaleSummary(elements) {
  const rows = parseSection(elements, PS_SUMMARY_COLUMNS);
  return rows.map(r => ({
    tradeDate: r.tradeDate || '',
    symbol: r.symbol || '',
    subtype: r.subtype || '',
    totalQty: parseFloat(r.totalQtyLong || '0'),
    grossPnL: parseFloat(r.grossPnL || '0'),
    description: (r.description || '').replace(/\s+/g, ' ').trim(),
  })).filter(t => t.symbol);
}

function parseOpenPositionSummary(elements) {
  const rows = parseSection(elements, OPEN_POS_SUMMARY_COLUMNS);
  return rows.map(r => ({
    symbol: r.symbol || '',
    subtype: r.subtype || '',
    qty: parseFloat(r.totalLong || '0'),
    avgPrice: parseFloat(r.avgLongPrice || '0'),
    unrealizedPnL: parseFloat(r.unrealizedPnL || '0'),
    marketValue: parseFloat(r.marketValue || '0'),
    description: (r.description || '').replace(/\s+/g, ' ').trim(),
  })).filter(t => t.symbol);
}

function parseAccountSummary(elements) {
  const rows = groupIntoRows(elements);
  const summary = {};

  const keyMap = {
    'Beginning Cash Balance': 'beginningCashBalance',
    'Commissions': 'commissions',
    'Exchange Fees': 'exchangeFees',
    'NFA Fees': 'nfaFees',
    'Total Commissions and Fees': 'totalFees',
    'Gross Profit and Loss': 'grossPnL',
    'Event Contract Trade Costs / Proceeds': 'eventContractCosts',
    'Cash Activity': 'cashActivity',
    'Ending Cash Balance': 'endingCashBalance',
    'Open Trade Equity / Unrealized Profit and Loss': 'unrealizedPnL',
    'Net Liquidity': 'netLiquidity',
    'Event Contracts Open Position Market Value': 'openPositionValue',
  };

  for (const row of rows) {
    if (isHeaderRow(row)) continue;
    const sorted = [...row].sort((a, b) => a.x - b.x);
    if (sorted.length < 2) continue;

    const label = sorted[0].text.trim();
    const value = sorted[1]?.text?.trim();

    for (const [pattern, key] of Object.entries(keyMap)) {
      if (label.startsWith(pattern)) {
        summary[key] = parseFloat(value || '0');
        break;
      }
    }
  }

  return summary;
}

function parseStatementDate(elements) {
  for (const el of elements) {
    if (el.text.startsWith('Date:')) {
      return el.text.replace('Date:', '').trim();
    }
    const match = el.text.match(/^(\d{4}-\d{2}-\d{2})$/);
    if (match && el.page === 0 && el.x > 20) {
      return match[1];
    }
  }
  return null;
}

export async function parseStatement(filePath) {
  const pdfData = await loadPdf(filePath);
  const elements = flattenTexts(pdfData);
  const sections = identifySections(elements);
  const date = parseStatementDate(elements);

  return {
    date,
    trades: parseTrades(sections['Daily Trade Confirmations'] || []),
    tradeSummary: parseTradeSummary(sections['Trade Confirmation Summary'] || []),
    purchaseSaleSummary: parsePurchaseSaleSummary(sections['Purchase and Sale Summary'] || []),
    openPositionSummary: parseOpenPositionSummary(sections['Open Position Summary'] || []),
    accountSummary: parseAccountSummary(sections['Account Summary'] || []),
  };
}
