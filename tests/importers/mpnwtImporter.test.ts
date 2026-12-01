// @vitest-environment jsdom
import { strToU8, zipSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import { exportTransactionsToCsv, neutralizeCsvCell } from '../../src/importers/csvExporter';
import { parseMpnwtXlsx, uuidv5 } from '../../src/importers/mpnwtExcelImporter';
import type { Transaction } from '../../src/types/models';

function buildSyntheticMpnwtXlsx(): Uint8Array {
  const sharedStrings = [
    'food', 'groceries', 'income', 'salary',
    'Y', 'M', 'D', 'Transaction', 'Amount', 'Primary', 'Secondary', 'Notes',
    'Withdrawal', 'Deposit', 'vacation', 'flights', 'Dinner & flights',
    '2022', 'Jan', 'Stocks / ETF', 'VWCE', 'Cash - Liquidity', 'Fideuram', 'Cash OH',
    'NW', 'Finance', 'Cash Flow', 'Income', 'Expenses', 'FIRE (IDEAL)',
    'Monthly Target Allowance', 'Desired WR',
    '2025', 'AMS:SWRD', 'IT - BBVA', 'SWRD',
  ];

  const ssMap = new Map<string, number>();
  sharedStrings.forEach((s, i) => ssMap.set(s, i));
  const sIdx = (s: string) => ssMap.get(s)!;

  const sharedStringsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" count="${sharedStrings.length}" uniqueCount="${sharedStrings.length}">
${sharedStrings.map((s) => `  <si><t>${s.replace(/&/g, '&amp;')}</t></si>`).join('\n')}
</sst>`;

  const workbookXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  <sheets>
    <sheet name="categories" sheetId="1" r:id="rId1"/>
    <sheet name="transactions" sheetId="2" r:id="rId2"/>
    <sheet name="2023" sheetId="3" r:id="rId3"/>
    <sheet name="2026" sheetId="4" r:id="rId4"/>
    <sheet name="2027" sheetId="5" r:id="rId5"/>
  </sheets>
</workbook>`;

  const relsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>
  <Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet2.xml"/>
  <Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet3.xml"/>
  <Relationship Id="rId4" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet4.xml"/>
  <Relationship Id="rId5" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet5.xml"/>
</Relationships>`;

  const categoriesXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <sheetData>
    <row r="1"><c r="A" t="s"><v>${sIdx('food')}</v></c><c r="B" t="s"><v>${sIdx('groceries')}</v></c></row>
    <row r="2"><c r="A" t="s"><v>${sIdx('income')}</v></c><c r="B" t="s"><v>${sIdx('salary')}</v></c></row>
  </sheetData>
</worksheet>`;

  const transactionsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <sheetData>
    <row r="1">
      <c r="A" t="s"><v>${sIdx('Y')}</v></c><c r="B" t="s"><v>${sIdx('M')}</v></c><c r="C" t="s"><v>${sIdx('D')}</v></c>
      <c r="D" t="s"><v>${sIdx('Transaction')}</v></c><c r="E" t="s"><v>${sIdx('Amount')}</v></c>
      <c r="F" t="s"><v>${sIdx('Primary')}</v></c><c r="G" t="s"><v>${sIdx('Secondary')}</v></c><c r="H" t="s"><v>${sIdx('Notes')}</v></c>
    </row>
    <row r="2">
      <c r="A"><v>26</v></c><c r="B"><v>11</v></c><c r="C"><v>30</v></c>
      <c r="D" t="s"><v>${sIdx('Withdrawal')}</v></c><c r="E"><v>-53.52</v></c>
      <c r="F" t="s"><v>${sIdx('food')}</v></c><c r="G" t="s"><v>${sIdx('groceries')}</v></c><c r="H" t="s"><v>${sIdx('groceries')}</v></c>
    </row>
    <row r="3">
      <c r="A"><v>26</v></c><c r="B"><v>11</v></c><c r="C"><v>25</v></c>
      <c r="D" t="s"><v>${sIdx('Deposit')}</v></c><c r="E"><v>2100</v></c>
      <c r="F" t="s"><v>${sIdx('income')}</v></c><c r="G" t="s"><v>${sIdx('salary')}</v></c><c r="H" t="s"><v>${sIdx('salary')}</v></c>
    </row>
    <row r="4">
      <c r="A"><v>25</v></c><c r="B"><v>6</v></c><c r="C"><v>10</v></c>
      <c r="D" t="s"><v>${sIdx('Withdrawal')}</v></c><c r="E"><v>-180</v></c>
      <c r="F" t="s"><v>${sIdx('vacation')}</v></c><c r="G" t="s"><v>${sIdx('flights')}</v></c><c r="H" t="s"><v>${sIdx('Dinner & flights')}</v></c>
    </row>
  </sheetData>
</worksheet>`;

  const sheet2023Xml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <sheetData>
    <row r="1"><c r="B" t="s"><v>${sIdx('2022')}</v></c><c r="C" t="s"><v>${sIdx('Jan')}</v></c></row>
    <row r="4"><c r="A" t="s"><v>${sIdx('Stocks / ETF')}</v></c></row>
    <row r="5"><c r="A" t="s"><v>${sIdx('VWCE')}</v></c><c r="B"><v>0</v></c><c r="C"><v>957</v></c></row>
    <row r="7"><c r="A" t="s"><v>${sIdx('Cash - Liquidity')}</v></c></row>
    <row r="8"><c r="A" t="s"><v>${sIdx('Fideuram')}</v></c><c r="B"><v>2875.96</v></c><c r="C"><v>3687.35</v></c></row>
    <row r="10"><c r="A" t="s"><v>${sIdx('Cash OH')}</v></c><c r="B"><v>0</v></c><c r="C"><v>205</v></c></row>
    <row r="12"><c r="A" t="s"><v>${sIdx('NW')}</v></c></row>
    <row r="16"><c r="A" t="s"><v>${sIdx('Finance')}</v></c></row>
    <row r="17"><c r="A" t="s"><v>${sIdx('VWCE')}</v></c><c r="B"><v>90.77</v></c><c r="C"><v>95.7</v></c></row>
    <row r="24"><c r="A" t="s"><v>${sIdx('Cash Flow')}</v></c></row>
    <row r="25"><c r="A" t="s"><v>${sIdx('Income')}</v></c><c r="C"><v>2012.01</v></c></row>
    <row r="26"><c r="A" t="s"><v>${sIdx('Expenses')}</v></c><c r="C"><v>-1055.62</v></c></row>
    <row r="30"><c r="A" t="s"><v>${sIdx('FIRE (IDEAL)')}</v></c></row>
    <row r="31"><c r="A" t="s"><v>${sIdx('Monthly Target Allowance')}</v></c><c r="C"><v>1450</v></c></row>
    <row r="34"><c r="A" t="s"><v>${sIdx('Desired WR')}</v></c><c r="C"><v>0.035</v></c></row>
  </sheetData>
</worksheet>`;

  const sheet2026Xml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <sheetData>
    <row r="1"><c r="B" t="s"><v>${sIdx('2025')}</v></c><c r="C" t="s"><v>${sIdx('Jan')}</v></c></row>
    <row r="4"><c r="A" t="s"><v>${sIdx('Stocks / ETF')}</v></c></row>
    <row r="5"><c r="A" t="s"><v>${sIdx('SWRD')}</v></c><c r="N"><v>5852.687535</v></c></row>
    <row r="7"><c r="A" t="s"><v>${sIdx('Cash - Liquidity')}</v></c></row>
    <row r="8"><c r="A" t="s"><v>${sIdx('IT - BBVA')}</v></c><c r="N"><v>3006.15</v></c></row>
    <row r="20"><c r="A" t="s"><v>${sIdx('NW')}</v></c></row>
    <row r="24"><c r="A" t="s"><v>${sIdx('Finance')}</v></c></row>
    <row r="25"><c r="A" t="s"><v>${sIdx('AMS:SWRD')}</v></c><c r="B"><v>40.77</v></c><c r="N"><v>46.92</v></c></row>
    <row r="32"><c r="A" t="s"><v>${sIdx('Cash Flow')}</v></c></row>
    <row r="33"><c r="A" t="s"><v>${sIdx('Income')}</v></c><c r="N"><f>SUMIFS(transactions!$E:$E)</f><v>0</v></c></row>
    <row r="34"><c r="A" t="s"><v>${sIdx('Expenses')}</v></c><c r="N"><f>SUMIFS(transactions!$E:$E)</f><v>0</v></c></row>
  </sheetData>
</worksheet>`;

  const empty2027Xml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <sheetData/>
</worksheet>`;

  return zipSync({
    'xl/sharedStrings.xml': strToU8(sharedStringsXml),
    'xl/workbook.xml': strToU8(workbookXml),
    'xl/_rels/workbook.xml.rels': strToU8(relsXml),
    'xl/worksheets/sheet1.xml': strToU8(categoriesXml),
    'xl/worksheets/sheet2.xml': strToU8(transactionsXml),
    'xl/worksheets/sheet3.xml': strToU8(sheet2023Xml),
    'xl/worksheets/sheet4.xml': strToU8(sheet2026Xml),
    'xl/worksheets/sheet5.xml': strToU8(empty2027Xml),
  });
}

describe('mpnwtExcelImporter', () => {
  it('parses synthetic mpnwt.xlsx categories, transactions, snapshots, aliases, and FIRE settings', () => {
    const bytes = buildSyntheticMpnwtXlsx();
    const payload = parseMpnwtXlsx(bytes, 1700000000000);

    expect(payload.categories).toHaveLength(2);
    expect(payload.categories[0]).toMatchObject({
      primary_name: 'food',
      secondary_name: 'groceries',
      type: 'expense',
    });
    expect(payload.categories[1]).toMatchObject({
      primary_name: 'income',
      secondary_name: 'salary',
      type: 'income',
    });

    expect(payload.transactions).toHaveLength(3);
    expect(payload.transactions[0]).toMatchObject({
      date: '2026-11-30',
      type: 'withdrawal',
      amount: -53.52,
      category_id: payload.categories[0].id,
      primary_category: 'food',
      secondary_category: 'groceries',
    });
    expect(payload.transactions[1]).toMatchObject({
      date: '2026-11-25',
      type: 'deposit',
      amount: 2100,
      category_id: payload.categories[1].id,
    });
    // Unmatched category ('vacation', 'flights') keeps category_id = null while preserving labels
    expect(payload.transactions[2]).toMatchObject({
      date: '2025-06-10',
      type: 'withdrawal',
      amount: -180,
      category_id: null,
      primary_category: 'vacation',
      secondary_category: 'flights',
      notes: 'Dinner & flights',
    });

    // Normalized account aliases
    const accountNames = payload.accounts.map((a) => a.name);
    expect(accountNames).toContain('IT - Fideuram');
    expect(accountNames).toContain('Cash on hand');
    expect(accountNames).toContain('IT - BBVA');

    // Normalized ETF symbols & quote tickers
    const swrd = payload.etfHoldings.find((e) => e.symbol === 'SWRD');
    expect(swrd).toBeDefined();
    expect(swrd?.quote_ticker).toBe('SWRD.AS');
    expect(swrd?.last_unit_price).toBeCloseTo(46.92, 2);
    expect(swrd?.current_shares).toBeCloseTo(5852.687535 / 46.92, 5);

    // 2022-12 baseline + 2023-01..12 + 2026-01..12 = 25 snapshots (2027 skipped)
    expect(payload.monthlySnapshots).toHaveLength(25);
    const dec2022 = payload.monthlySnapshots.find((s) => s.year_month === '2022-12');
    expect(dec2022?.total_liquidity).toBeCloseTo(2875.96, 2);
    expect(dec2022?.total_net_worth).toBeCloseTo(2875.96, 2);

    const jan2023 = payload.monthlySnapshots.find((s) => s.year_month === '2023-01');
    expect(jan2023?.override_income).toBeCloseTo(2012.01, 2);
    expect(jan2023?.override_expenses).toBeCloseTo(1055.62, 2);
    expect(jan2023?.total_stocks).toBeCloseTo(957, 2);
    expect(jan2023?.total_liquidity).toBeCloseTo(3892.35, 2);

    const dec2026 = payload.monthlySnapshots.find((s) => s.year_month === '2026-12');
    expect(dec2026?.override_income).toBeNull();
    expect(dec2026?.override_expenses).toBeNull();
    expect(dec2026?.total_net_worth).toBeCloseTo(8858.837535, 5);

    // FIRE settings parsed from 2023 sheet
    const settingsMap = Object.fromEntries(payload.financialSettings.map((s) => [s.key, s.value]));
    expect(settingsMap.fire_monthly_target_allowance).toBe('1450');
    expect(settingsMap.fire_desired_wr).toBe('0.035');
  });

  it('produces 100% deterministic UUIDv5 IDs across repeated imports', () => {
    const bytes = buildSyntheticMpnwtXlsx();
    const first = parseMpnwtXlsx(bytes, 1700000000000);
    const second = parseMpnwtXlsx(bytes, 1700000009999);

    expect(first.categories.map((c) => c.id)).toEqual(second.categories.map((c) => c.id));
    expect(first.transactions.map((t) => t.id)).toEqual(second.transactions.map((t) => t.id));
    expect(first.accounts.map((a) => a.id)).toEqual(second.accounts.map((a) => a.id));
    expect(first.etfHoldings.map((e) => e.id)).toEqual(second.etfHoldings.map((e) => e.id));
    expect(first.accountSnapshots.map((s) => s.id)).toEqual(second.accountSnapshots.map((s) => s.id));
    expect(first.etfSnapshots.map((s) => s.id)).toEqual(second.etfSnapshots.map((s) => s.id));

    expect(uuidv5('category:food:groceries')).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
    );
  });
});

describe('csvExporter', () => {
  it('neutralizes spreadsheet formula injection triggers (=, +, -, @, \\t, \\r)', () => {
    expect(neutralizeCsvCell('=CMD("calc")')).toBe("'=CMD(\"\"calc\"\")".startsWith('\"') ? neutralizeCsvCell('=CMD("calc")') : `"'=CMD(""calc"")"`);
    expect(neutralizeCsvCell('=SUM(A1:A2)')).toBe("'=SUM(A1:A2)");
    expect(neutralizeCsvCell('+1+1')).toBe("'+1+1");
    expect(neutralizeCsvCell('-1+1')).toBe("'-1+1");
    expect(neutralizeCsvCell('@SUM(1,1)')).toBe('"\'@SUM(1,1)"');
    expect(neutralizeCsvCell('\tcmd')).toBe("'\tcmd");
    expect(neutralizeCsvCell('\rcmd')).toBe('"\'\rcmd"');
    expect(neutralizeCsvCell('normal, note')).toBe('"normal, note"');
  });

  it('exports active transactions with formula-safe text and numeric negative amounts', () => {
    const txs: Transaction[] = [
      {
        id: 'tx-1',
        date: '2026-11-30',
        type: 'withdrawal',
        amount: -53.52,
        category_id: 'cat-1',
        primary_category: 'food',
        secondary_category: 'groceries',
        notes: '=HYPERLINK("http://evil.example","click")',
        created_at_ms: 1700000000000,
        updated_at_ms: 1700000000000,
        deleted_at_ms: null,
      },
      {
        id: 'tx-deleted',
        date: '2026-11-29',
        type: 'withdrawal',
        amount: -10,
        category_id: null,
        primary_category: 'food',
        secondary_category: '',
        notes: 'should be excluded',
        created_at_ms: 1700000000000,
        updated_at_ms: 1700000000000,
        deleted_at_ms: 1700000001000,
      },
    ];

    const csv = exportTransactionsToCsv(txs);
    const lines = csv.trim().split('\r\n');
    expect(lines).toHaveLength(2);
    expect(lines[0]).toBe('date,type,amount,primary_category,secondary_category,notes,id');
    expect(lines[1]).toBe(
      '2026-11-30,withdrawal,-53.52,food,groceries,"\'=HYPERLINK(""http://evil.example"",""click"")",tx-1',
    );
  });
});
