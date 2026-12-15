import React, { useState, useRef } from 'react';
import {
  View, Text, TextInput, TouchableOpacity, ScrollView,
  StyleSheet, Alert, Share, FlatList, Dimensions,
} from 'react-native';
import * as FileSystem from 'expo-file-system';
import { Ionicons } from '@expo/vector-icons';

const DEFAULT_ROWS = 10;
const DEFAULT_COLS = 4;
const DEFAULT_HEADERS = ['Item', 'Price', 'Qty', 'Total'];
const { width: SCREEN_WIDTH } = Dimensions.get('window');

// ── Formula engine ────────────────────────────────────────────────────────────

function colLetterToIndex(letter) {
  return letter.toUpperCase().charCodeAt(0) - 65;
}

function parseCellRef(ref, cells, headers) {
  const m = ref.match(/^([A-Za-z]+)(\d+)$/);
  if (!m) return null;
  const col = colLetterToIndex(m[1]);
  const row = parseInt(m[2], 10) - 1;
  if (row < 0 || col < 0) return null;
  if (!cells[row] || !cells[row][col]) return null;
  const val = cells[row][col].computed;
  return val === '' || val == null ? 0 : parseFloat(val) || val;
}

function parseRange(range, cells) {
  const m = range.match(/^([A-Za-z]+)(\d+):([A-Za-z]+)(\d+)$/);
  if (!m) return [];
  const c1 = colLetterToIndex(m[1]);
  const r1 = parseInt(m[2], 10) - 1;
  const c2 = colLetterToIndex(m[3]);
  const r2 = parseInt(m[4], 10) - 1;
  const values = [];
  for (let r = r1; r <= r2; r++) {
    for (let c = c1; c <= c2; c++) {
      if (cells[r] && cells[r][c] != null) {
        const v = cells[r][c].computed;
        const n = parseFloat(v);
        if (!isNaN(n)) values.push(n);
      }
    }
  }
  return values;
}

// Safe arithmetic evaluator — parses and computes +,-,*,/ without eval/Function
// Handles: "100+200*0.075", "1920-1080/2", etc.
function safeEval(expr) {
  try {
    // Tokenise into numbers and operators
    const tokens = expr.match(/([+\-*/()]|\d+\.?\d*)/g);
    if (!tokens) return NaN;
    let pos = 0;
    function peek() { return tokens[pos]; }
    function consume() { return tokens[pos++]; }
    function parseExpr() {
      let left = parseTerm();
      while (peek() === '+' || peek() === '-') {
        const op = consume();
        const right = parseTerm();
        left = op === '+' ? left + right : left - right;
      }
      return left;
    }
    function parseTerm() {
      let left = parseFactor();
      while (peek() === '*' || peek() === '/') {
        const op = consume();
        const right = parseFactor();
        left = op === '*' ? left * right : (right !== 0 ? left / right : NaN);
      }
      return left;
    }
    function parseFactor() {
      const t = peek();
      if (t === '(') { consume(); const v = parseExpr(); consume(); return v; }
      if (t === '-') { consume(); return -parseFactor(); }
      return parseFloat(consume()) || 0;
    }
    return parseExpr();
  } catch (_) { return NaN; }
}

function evaluateFormula(formula, cells) {
  if (!formula || !formula.startsWith('=')) return formula;
  const expr = formula.slice(1).trim();

  try {
    // TODAY()
    if (/^TODAY\(\)$/i.test(expr)) {
      return new Date().toLocaleDateString();
    }

    // SUM(range)
    const sumM = expr.match(/^SUM\(([^)]+)\)(.*)$/i);
    if (sumM) {
      const vals = parseRange(sumM[1].trim(), cells);
      const sum = vals.reduce((a, b) => a + b, 0);
      const tail = sumM[2].trim();
      if (tail) {
        return evalArith(sum, tail, cells);
      }
      return sum;
    }

    // AVERAGE(range)
    const avgM = expr.match(/^AVERAGE\(([^)]+)\)$/i);
    if (avgM) {
      const vals = parseRange(avgM[1].trim(), cells);
      return vals.length ? vals.reduce((a, b) => a + b, 0) / vals.length : 0;
    }

    // MIN(range)
    const minM = expr.match(/^MIN\(([^)]+)\)$/i);
    if (minM) {
      const vals = parseRange(minM[1].trim(), cells);
      return vals.length ? Math.min(...vals) : 0;
    }

    // MAX(range)
    const maxM = expr.match(/^MAX\(([^)]+)\)$/i);
    if (maxM) {
      const vals = parseRange(maxM[1].trim(), cells);
      return vals.length ? Math.max(...vals) : 0;
    }

    // COUNT(range)
    const countM = expr.match(/^COUNT\(([^)]+)\)$/i);
    if (countM) {
      return parseRange(countM[1].trim(), cells).length;
    }

    // ROUND(cellRef, decimals)
    const roundM = expr.match(/^ROUND\(([A-Za-z]+\d+),\s*(\d+)\)$/i);
    if (roundM) {
      const val = parseCellRef(roundM[1], cells);
      const dec = parseInt(roundM[2], 10);
      return parseFloat((parseFloat(val) || 0).toFixed(dec));
    }

    // CONCAT(a, b, ...)
    const concatM = expr.match(/^CONCAT\((.+)\)$/i);
    if (concatM) {
      const parts = splitArgs(concatM[1]);
      return parts.map(p => resolveArg(p.trim(), cells)).join('');
    }

    // UPPER(cellRef)
    const upperM = expr.match(/^UPPER\(([A-Za-z]+\d+)\)$/i);
    if (upperM) {
      const val = parseCellRef(upperM[1], cells);
      return String(val == null ? '' : val).toUpperCase();
    }

    // LOWER(cellRef)
    const lowerM = expr.match(/^LOWER\(([A-Za-z]+\d+)\)$/i);
    if (lowerM) {
      const val = parseCellRef(lowerM[1], cells);
      return String(val == null ? '' : val).toLowerCase();
    }

    // LEN(cellRef)
    const lenM = expr.match(/^LEN\(([A-Za-z]+\d+)\)$/i);
    if (lenM) {
      const val = parseCellRef(lenM[1], cells);
      return String(val == null ? '' : val).length;
    }

    // PERCENTAGE(A1, B1) → A1 / B1 * 100
    const pctM = expr.match(/^PERCENTAGE\(([A-Za-z]+\d+),\s*([A-Za-z]+\d+)\)$/i);
    if (pctM) {
      const a = parseFloat(parseCellRef(pctM[1], cells)) || 0;
      const b = parseFloat(parseCellRef(pctM[2], cells)) || 0;
      return b === 0 ? '#DIV/0!' : parseFloat(((a / b) * 100).toFixed(4));
    }

    // IF(condition, trueVal, falseVal)
    const ifM = expr.match(/^IF\((.+)\)$/i);
    if (ifM) {
      const args = splitArgs(ifM[1]);
      if (args.length < 3) return '#ERROR';
      const condResult = evalCondition(args[0].trim(), cells);
      return condResult
        ? resolveArg(args[1].trim(), cells)
        : resolveArg(args[2].trim(), cells);
    }

    // Pure arithmetic expression with cell references e.g. =A1*B1 or =A1+B2*0.075
    const resolved = resolveExprCells(expr, cells);
    // Safe arithmetic evaluator (no eval/Function — not supported in Hermes)
    const result = safeEval(resolved);
    return typeof result === 'number' && isFinite(result)
      ? parseFloat(result.toFixed(10))
      : result;
  } catch (_) {
    return '#ERROR';
  }
}

function splitArgs(str) {
  const args = [];
  let depth = 0;
  let cur = '';
  for (let i = 0; i < str.length; i++) {
    const ch = str[i];
    if (ch === '(' || ch === '"') depth++;
    if (ch === ')' || (ch === '"' && depth > 0)) depth--;
    if (ch === ',' && depth === 0) {
      args.push(cur);
      cur = '';
    } else {
      cur += ch;
    }
  }
  args.push(cur);
  return args;
}

function resolveArg(arg, cells) {
  if (/^".*"$/.test(arg)) return arg.slice(1, -1);
  if (/^'.*'$/.test(arg)) return arg.slice(1, -1);
  if (/^[A-Za-z]+\d+$/.test(arg)) {
    const v = parseCellRef(arg, cells);
    return v == null ? '' : v;
  }
  const n = parseFloat(arg);
  return isNaN(n) ? arg : n;
}

function resolveExprCells(expr, cells) {
  return expr.replace(/([A-Za-z]+)(\d+)/g, (match, col, row) => {
    const v = parseCellRef(match, cells);
    if (typeof v === 'number') return String(v);
    if (typeof v === 'string') return JSON.stringify(v);
    return '0';
  });
}

function evalArith(base, tail, cells) {
  const resolved = resolveExprCells(tail, cells);
  // eslint-disable-next-line no-new-func
  return new Function('return (' + base + resolved + ')')();
}

function evalCondition(cond, cells) {
  const resolved = resolveExprCells(cond, cells);
  // eslint-disable-next-line no-new-func
  return new Function('return (' + resolved + ')')();
}

// ── Helpers ───────────────────────────────────────────────────────────────────

function formatNumber(val, currency, fmt) {
  const n = parseFloat(val);
  if (isNaN(n)) return String(val == null ? '' : val);
  if (fmt === 'pct') return (n * 100).toFixed(2) + '%';
  const formatted = n.toLocaleString('en', { maximumFractionDigits: 2 });
  if (fmt === 'currency') return (currency || '₦') + formatted;
  return formatted;
}

function makeCell(value = '') {
  return { value, formula: '', computed: value };
}

function makeGrid(rows, cols) {
  return Array.from({ length: rows }, () =>
    Array.from({ length: cols }, () => makeCell())
  );
}

function recompute(grid, headers) {
  return grid.map((row, ri) =>
    row.map((cell, ci) => {
      if (!cell.formula) {
        return { ...cell, computed: cell.value };
      }
      const computed = evaluateFormula(cell.formula, grid);
      return { ...cell, computed };
    })
  );
}

function colLabel(i) {
  return String.fromCharCode(65 + i);
}

// ── Component ─────────────────────────────────────────────────────────────────

export default function SpreadsheetScreen({ navigation, route }) {
  const { chatId, onSend } = (route && route.params) || {};

  const [title, setTitle] = useState('📊 Spreadsheet');
  const [headers, setHeaders] = useState(DEFAULT_HEADERS.slice(0, DEFAULT_COLS));
  const [grid, setGrid] = useState(() => recompute(makeGrid(DEFAULT_ROWS, DEFAULT_COLS)));
  const [selectedCell, setSelectedCell] = useState(null); // { row, col }
  const [formulaBarText, setFormulaBarText] = useState('');
  const [currency, setCurrency] = useState('₦');
  const [cellFormats, setCellFormats] = useState({}); // key `r,c` → { bold, italic, fmt, bgColor, align }
  const [filterVisible, setFilterVisible] = useState(false);
  const [filterCol, setFilterCol] = useState(null);
  const [filterValue, setFilterValue] = useState(null);
  const [sortState, setSortState] = useState(null); // { col, dir }

  const hScrollRef = useRef(null);

  const numCols = headers.length;
  const numRows = grid.length;
  const COL_WIDTH = Math.max(80, Math.floor((SCREEN_WIDTH - 40) / numCols));

  // Recompute helper
  function updateGrid(newGrid) {
    setGrid(recompute(newGrid, headers));
  }

  // Get cell format
  function getCellFmt(r, c) {
    return cellFormats[`${r},${c}`] || {};
  }

  function setCellFmt(r, c, patch) {
    setCellFormats(prev => ({
      ...prev,
      [`${r},${c}`]: { ...(prev[`${r},${c}`] || {}), ...patch },
    }));
  }

  // Select a cell
  function selectCell(r, c) {
    setSelectedCell({ row: r, col: c });
    const cell = grid[r][c];
    setFormulaBarText(cell.formula || cell.value || '');
  }

  // Edit cell value from grid
  function handleCellChange(r, c, text) {
    const newGrid = grid.map(row => row.map(cell => ({ ...cell })));
    if (text.startsWith('=')) {
      newGrid[r][c] = { value: text, formula: text, computed: evaluateFormula(text, newGrid) };
    } else {
      newGrid[r][c] = { value: text, formula: '', computed: text };
    }
    updateGrid(newGrid);
  }

  // Edit from formula bar
  function handleFormulaBarSubmit() {
    if (!selectedCell) return;
    const { row, col } = selectedCell;
    handleCellChange(row, col, formulaBarText);
  }

  // Add row
  function addRow() {
    const newGrid = [...grid, Array.from({ length: numCols }, () => makeCell())];
    updateGrid(newGrid);
  }

  // Add column
  function addColumn() {
    const newHeaders = [...headers, colLabel(numCols)];
    const newGrid = grid.map(row => [...row, makeCell()]);
    setHeaders(newHeaders);
    updateGrid(newGrid);
  }

  // Sort column
  function sortColumn(col, dir) {
    const sorted = [...grid].sort((a, b) => {
      const av = a[col].computed;
      const bv = b[col].computed;
      const an = parseFloat(av);
      const bn = parseFloat(bv);
      if (!isNaN(an) && !isNaN(bn)) {
        return dir === 'asc' ? an - bn : bn - an;
      }
      return dir === 'asc'
        ? String(av).localeCompare(String(bv))
        : String(bv).localeCompare(String(av));
    });
    setSortState({ col, dir });
    updateGrid(sorted);
  }

  function handleHeaderTap(col) {
    // Sort toggle
    if (sortState && sortState.col === col) {
      sortColumn(col, sortState.dir === 'asc' ? 'desc' : 'asc');
    } else {
      sortColumn(col, 'asc');
    }
  }

  function handleFilterOpen(col) {
    setFilterCol(col);
    setFilterValue(null);
    setFilterVisible(true);
  }

  // Visible rows (after filter)
  const visibleRows = grid.filter(row => {
    if (filterCol == null || filterValue == null) return true;
    return String(row[filterCol].computed) === String(filterValue);
  });

  // Grand totals row
  const totals = Array.from({ length: numCols }, (_, ci) => {
    const vals = grid.map(r => parseFloat(r[ci].computed)).filter(v => !isNaN(v));
    return vals.length ? vals.reduce((a, b) => a + b, 0) : '';
  });

  // ── Format as text table ──────────────────────────────────────────────────

  function formatAsText() {
    const colWidths = headers.map((h, ci) => {
      const vals = [h, ...grid.map(r => String(r[ci].computed || ''))];
      return Math.max(...vals.map(v => v.length)) + 2;
    });

    function padEnd(s, n) {
      const str = String(s || '');
      return str + ' '.repeat(Math.max(0, n - str.length));
    }
    function padStart(s, n) {
      const str = String(s || '');
      return ' '.repeat(Math.max(0, n - str.length)) + str;
    }

    const totalWidth = colWidths.reduce((a, b) => a + b, 0);
    const bar = '━'.repeat(totalWidth);
    const dash = '─'.repeat(totalWidth);

    const headerRow = headers.map((h, i) => padEnd(h, colWidths[i])).join('');
    const rows = grid.map(row =>
      row.map((cell, ci) => padEnd(String(cell.computed || ''), colWidths[ci])).join('')
    );

    const totalRow = totals.map((t, ci) =>
      ci === 0 ? padEnd('TOTAL', colWidths[ci]) : padEnd(t !== '' ? formatNumber(t, currency, 'currency') : '', colWidths[ci])
    ).join('');

    const lines = [
      title,
      bar,
      headerRow,
      dash,
      ...rows.map(r => r + '\n' + dash),
      totalRow,
      bar,
    ];
    return lines.join('\n');
  }

  // ── Send as text ──────────────────────────────────────────────────────────

  function handleSendAsText() {
    const text = formatAsText();
    if (typeof onSend === 'function') {
      onSend(text);
    }
    navigation.goBack();
  }

  // ── Save as CSV ───────────────────────────────────────────────────────────

  async function handleSaveCSV() {
    const lines = [
      headers.join(','),
      ...grid.map(row => row.map(c => '"' + String(c.computed || '').replace(/"/g, '""') + '"').join(',')),
    ];
    const csv = lines.join('\n');
    const path = FileSystem.documentDirectory + 'spreadsheet.csv';
    try {
      await FileSystem.writeAsStringAsync(path, csv, { encoding: FileSystem.EncodingType.UTF8 });
      await Share.share({ url: path, message: title });
    } catch (err) {
      Alert.alert('Error', 'Could not save CSV: ' + (err.message || ''));
    }
  }

  // ── Render filter unique values ───────────────────────────────────────────

  function renderFilterModal() {
    if (!filterVisible || filterCol == null) return null;
    const unique = [...new Set(grid.map(r => String(r[filterCol].computed || '')))];
    return (
      <View style={styles.filterOverlay}>
        <View style={styles.filterBox}>
          <Text style={styles.filterTitle}>Filter: {headers[filterCol]}</Text>
          <TouchableOpacity style={styles.filterItem} onPress={() => { setFilterValue(null); setFilterVisible(false); }}>
            <Text style={styles.filterItemText}>Show All</Text>
          </TouchableOpacity>
          {unique.map(v => (
            <TouchableOpacity key={v} style={styles.filterItem} onPress={() => { setFilterValue(v); setFilterVisible(false); }}>
              <Text style={styles.filterItemText}>{v}</Text>
            </TouchableOpacity>
          ))}
          <TouchableOpacity style={styles.filterItem} onPress={() => setFilterVisible(false)}>
            <Text style={[styles.filterItemText, { color: '#ff4444' }]}>Cancel</Text>
          </TouchableOpacity>
        </View>
      </View>
    );
  }

  // ── Cell formatting bar (shown when cell selected) ────────────────────────

  function renderCellFormatBar() {
    if (!selectedCell) return null;
    const { row, col } = selectedCell;
    const fmt = getCellFmt(row, col);
    return (
      <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.fmtBar}>
        {/* Bold */}
        <TouchableOpacity
          style={[styles.fmtBtn, fmt.bold && styles.fmtBtnActive]}
          onPress={() => setCellFmt(row, col, { bold: !fmt.bold })}
        >
          <Text style={[styles.fmtBtnText, { fontWeight: 'bold' }]}>B</Text>
        </TouchableOpacity>
        {/* Italic */}
        <TouchableOpacity
          style={[styles.fmtBtn, fmt.italic && styles.fmtBtnActive]}
          onPress={() => setCellFmt(row, col, { italic: !fmt.italic })}
        >
          <Text style={[styles.fmtBtnText, { fontStyle: 'italic' }]}>I</Text>
        </TouchableOpacity>
        {/* Currency */}
        <TouchableOpacity
          style={[styles.fmtBtn, fmt.fmt === 'currency' && styles.fmtBtnActive]}
          onPress={() => setCellFmt(row, col, { fmt: fmt.fmt === 'currency' ? '' : 'currency' })}
        >
          <Text style={styles.fmtBtnText}>₦</Text>
        </TouchableOpacity>
        {/* Percentage */}
        <TouchableOpacity
          style={[styles.fmtBtn, fmt.fmt === 'pct' && styles.fmtBtnActive]}
          onPress={() => setCellFmt(row, col, { fmt: fmt.fmt === 'pct' ? '' : 'pct' })}
        >
          <Text style={styles.fmtBtnText}>%</Text>
        </TouchableOpacity>
        {/* BG colors */}
        {[{ label: '◻', color: null }, { label: '🟡', color: '#7a6500' }, { label: '🟢', color: '#005a30' }, { label: '🔴', color: '#5a0000' }].map(bg => (
          <TouchableOpacity
            key={bg.label}
            style={[styles.fmtBtn, fmt.bgColor === bg.color && styles.fmtBtnActive]}
            onPress={() => setCellFmt(row, col, { bgColor: bg.color })}
          >
            <Text style={styles.fmtBtnText}>{bg.label}</Text>
          </TouchableOpacity>
        ))}
        {/* Align */}
        {[{ icon: 'reorder-two-outline', align: 'left' }, { icon: 'reorder-three-outline', align: 'center' }, { icon: 'reorder-four-outline', align: 'right' }].map(a => (
          <TouchableOpacity
            key={a.align}
            style={[styles.fmtBtn, fmt.align === a.align && styles.fmtBtnActive]}
            onPress={() => setCellFmt(row, col, { align: a.align })}
          >
            <Ionicons name={a.icon} size={16} color="#E8F4F8" />
          </TouchableOpacity>
        ))}
        {/* Currency toggle */}
        <TouchableOpacity style={styles.fmtBtn} onPress={() => setCurrency(c => c === '₦' ? '$' : '₦')}>
          <Text style={styles.fmtBtnText}>{currency === '₦' ? '$' : '₦'}</Text>
        </TouchableOpacity>
      </ScrollView>
    );
  }

  // ── Render cell ───────────────────────────────────────────────────────────

  function renderCell(row, col, r, c) {
    const isSelected = selectedCell && selectedCell.row === r && selectedCell.col === c;
    const fmt = getCellFmt(r, c);
    const displayVal = fmt.fmt
      ? formatNumber(row[c].computed, currency, fmt.fmt)
      : (typeof row[c].computed === 'number'
        ? row[c].computed.toLocaleString('en', { maximumFractionDigits: 2 })
        : String(row[c].computed || ''));

    return (
      <TouchableOpacity
        key={c}
        onPress={() => selectCell(r, c)}
        style={[
          styles.cell,
          { width: COL_WIDTH },
          isSelected && styles.cellSelected,
          fmt.bgColor ? { backgroundColor: fmt.bgColor } : null,
        ]}
      >
        {isSelected ? (
          <TextInput
            style={[
              styles.cellInput,
              fmt.bold && { fontWeight: 'bold' },
              fmt.italic && { fontStyle: 'italic' },
              fmt.align ? { textAlign: fmt.align } : null,
            ]}
            value={row[c].formula || row[c].value}
            onChangeText={t => handleCellChange(r, c, t)}
            onFocus={() => {
              setSelectedCell({ row: r, col: c });
              setFormulaBarText(row[c].formula || row[c].value || '');
            }}
            autoFocus
          />
        ) : (
          <Text
            style={[
              styles.cellText,
              fmt.bold && { fontWeight: 'bold' },
              fmt.italic && { fontStyle: 'italic' },
              fmt.align ? { textAlign: fmt.align } : { textAlign: 'right' },
            ]}
            numberOfLines={1}
          >
            {displayVal}
          </Text>
        )}
      </TouchableOpacity>
    );
  }

  // ── Auto-sum status ───────────────────────────────────────────────────────

  const autoSum = selectedCell
    ? (() => {
        const { row, col } = selectedCell;
        const colVals = grid.map(r => parseFloat(r[col].computed)).filter(v => !isNaN(v));
        if (colVals.length) return 'SUM: ' + colVals.reduce((a, b) => a + b, 0).toLocaleString('en', { maximumFractionDigits: 2 });
        return '';
      })()
    : '';

  // ── Render ────────────────────────────────────────────────────────────────

  return (
    <View style={styles.root}>
      {/* Title bar */}
      <View style={styles.titleBar}>
        <TouchableOpacity onPress={() => navigation.goBack()} style={{ padding: 6 }}>
          <Ionicons name="arrow-back" size={22} color="#E8F4F8" />
        </TouchableOpacity>
        <TextInput
          style={styles.titleInput}
          value={title}
          onChangeText={setTitle}
          placeholder="Spreadsheet title"
          placeholderTextColor="#4a7fa5"
        />
      </View>

      {/* Toolbar */}
      <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.toolbar}>
        <TouchableOpacity style={styles.toolBtn} onPress={addRow}>
          <Ionicons name="add-circle-outline" size={16} color="#00A86B" />
          <Text style={styles.toolBtnText}>Add Row</Text>
        </TouchableOpacity>
        <TouchableOpacity style={styles.toolBtn} onPress={addColumn}>
          <Ionicons name="add-circle-outline" size={16} color="#00A86B" />
          <Text style={styles.toolBtnText}>Add Col</Text>
        </TouchableOpacity>
        <TouchableOpacity style={styles.toolBtn} onPress={() => selectedCell && sortColumn(selectedCell.col, 'asc')}>
          <Text style={styles.toolBtnText}>Sort ▲</Text>
        </TouchableOpacity>
        <TouchableOpacity style={styles.toolBtn} onPress={() => selectedCell && sortColumn(selectedCell.col, 'desc')}>
          <Text style={styles.toolBtnText}>Sort ▼</Text>
        </TouchableOpacity>
        <TouchableOpacity style={styles.toolBtn} onPress={() => selectedCell && handleFilterOpen(selectedCell.col)}>
          <Ionicons name="filter-outline" size={16} color="#00A86B" />
          <Text style={styles.toolBtnText}>Filter</Text>
        </TouchableOpacity>
        {autoSum ? (
          <View style={[styles.toolBtn, { backgroundColor: '#005a30' }]}>
            <Text style={[styles.toolBtnText, { color: '#fff' }]}>{autoSum}</Text>
          </View>
        ) : null}
      </ScrollView>

      {/* Formula bar */}
      <View style={styles.formulaBar}>
        <Text style={styles.formulaBarLabel}>
          {selectedCell ? `${colLabel(selectedCell.col)}${selectedCell.row + 1}` : '  '}
        </Text>
        <TextInput
          style={styles.formulaBarInput}
          value={formulaBarText}
          onChangeText={t => {
            setFormulaBarText(t);
            if (selectedCell) handleCellChange(selectedCell.row, selectedCell.col, t);
          }}
          onSubmitEditing={handleFormulaBarSubmit}
          placeholder="=FORMULA or value"
          placeholderTextColor="#4a7fa5"
          returnKeyType="done"
        />
      </View>

      {/* Cell format bar */}
      {renderCellFormatBar()}

      {/* Grid */}
      <ScrollView horizontal ref={hScrollRef} style={{ flex: 1 }}>
        <ScrollView style={{ flex: 1 }}>
          {/* Frozen header row */}
          <View style={styles.headerRow}>
            <View style={[styles.rowNumCell, { width: 32 }]} />
            {headers.map((h, ci) => (
              <View key={ci} style={[styles.headerCell, { width: COL_WIDTH }]}>
                <TouchableOpacity onPress={() => handleHeaderTap(ci)} style={{ flex: 1, justifyContent: 'center' }}>
                  <TextInput
                    style={styles.headerInput}
                    value={h}
                    onChangeText={t => {
                      const newH = [...headers];
                      newH[ci] = t;
                      setHeaders(newH);
                    }}
                  />
                </TouchableOpacity>
                <TouchableOpacity onPress={() => handleFilterOpen(ci)} style={{ paddingHorizontal: 2 }}>
                  <Ionicons
                    name={sortState && sortState.col === ci ? (sortState.dir === 'asc' ? 'arrow-up' : 'arrow-down') : 'funnel-outline'}
                    size={12}
                    color="#4a7fa5"
                  />
                </TouchableOpacity>
              </View>
            ))}
          </View>

          {/* Data rows */}
          {visibleRows.map((row, ri) => (
            <View key={ri} style={styles.dataRow}>
              <View style={[styles.rowNumCell, { width: 32 }]}>
                <Text style={styles.rowNumText}>{ri + 1}</Text>
              </View>
              {row.map((_, ci) => renderCell(row, headers, ri, ci))}
            </View>
          ))}

          {/* Grand totals row */}
          <View style={[styles.dataRow, styles.totalsRow]}>
            <View style={[styles.rowNumCell, { width: 32 }]}>
              <Text style={styles.rowNumText}>Σ</Text>
            </View>
            {totals.map((t, ci) => (
              <View key={ci} style={[styles.cell, { width: COL_WIDTH, backgroundColor: '#005a30' }]}>
                <Text style={[styles.cellText, { color: '#fff', fontWeight: 'bold', textAlign: 'right' }]}>
                  {t !== '' ? formatNumber(t, currency, ci > 0 ? 'currency' : '') : ''}
                </Text>
              </View>
            ))}
          </View>
        </ScrollView>
      </ScrollView>

      {/* Filter modal */}
      {renderFilterModal()}

      {/* Bottom action bar */}
      <View style={styles.actionBar}>
        <TouchableOpacity style={styles.actionBtn} onPress={handleSendAsText}>
          <Text style={styles.actionBtnText}>📤 Send as Text</Text>
        </TouchableOpacity>
        <TouchableOpacity style={styles.actionBtn} onPress={() => Alert.alert('Screenshot feature coming soon')}>
          <Text style={styles.actionBtnText}>📸 Image</Text>
        </TouchableOpacity>
        <TouchableOpacity style={styles.actionBtn} onPress={handleSaveCSV}>
          <Text style={styles.actionBtnText}>💾 CSV</Text>
        </TouchableOpacity>
        <TouchableOpacity style={[styles.actionBtn, { backgroundColor: '#1a0a0a' }]} onPress={() => navigation.goBack()}>
          <Text style={[styles.actionBtnText, { color: '#ff4444' }]}>✖ Close</Text>
        </TouchableOpacity>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#060d14' },

  titleBar: {
    flexDirection: 'row', alignItems: 'center',
    backgroundColor: '#0d1b2a',
    paddingTop: 44, paddingBottom: 10, paddingHorizontal: 10,
    borderBottomWidth: 1, borderBottomColor: 'rgba(0,168,107,0.2)',
  },
  titleInput: {
    flex: 1, color: '#E8F4F8', fontSize: 17, fontWeight: '600',
    marginLeft: 8,
  },

  toolbar: {
    flexDirection: 'row',
    backgroundColor: '#0d1b2a',
    borderBottomWidth: 1, borderBottomColor: 'rgba(255,255,255,0.07)',
    maxHeight: 44,
  },
  toolBtn: {
    flexDirection: 'row', alignItems: 'center', gap: 4,
    paddingHorizontal: 10, paddingVertical: 10,
    borderRightWidth: 1, borderRightColor: 'rgba(255,255,255,0.07)',
  },
  toolBtnText: { color: '#00A86B', fontSize: 12 },

  formulaBar: {
    flexDirection: 'row', alignItems: 'center',
    backgroundColor: '#0f2033',
    paddingHorizontal: 8, paddingVertical: 6,
    borderBottomWidth: 1, borderBottomColor: 'rgba(0,168,107,0.2)',
  },
  formulaBarLabel: {
    color: '#00A86B', fontWeight: 'bold', fontSize: 13,
    minWidth: 32, marginRight: 8,
  },
  formulaBarInput: {
    flex: 1, color: '#E8F4F8', fontSize: 13,
    backgroundColor: 'rgba(255,255,255,0.05)', borderRadius: 6,
    paddingHorizontal: 8, paddingVertical: 4,
  },

  fmtBar: {
    backgroundColor: '#0d1b2a',
    maxHeight: 36,
    borderBottomWidth: 1, borderBottomColor: 'rgba(255,255,255,0.07)',
  },
  fmtBtn: {
    paddingHorizontal: 10, paddingVertical: 8,
    borderRightWidth: 1, borderRightColor: 'rgba(255,255,255,0.07)',
    justifyContent: 'center', alignItems: 'center',
  },
  fmtBtnActive: { backgroundColor: 'rgba(0,168,107,0.3)' },
  fmtBtnText: { color: '#E8F4F8', fontSize: 13 },

  headerRow: {
    flexDirection: 'row', backgroundColor: '#0d1b2a',
    borderBottomWidth: 2, borderBottomColor: 'rgba(0,168,107,0.4)',
  },
  headerCell: {
    flexDirection: 'row', alignItems: 'center',
    borderRightWidth: 1, borderRightColor: 'rgba(255,255,255,0.1)',
    paddingHorizontal: 4, height: 36,
  },
  headerInput: {
    flex: 1, color: '#00A86B', fontWeight: '700', fontSize: 13,
    textAlign: 'center',
  },
  rowNumCell: {
    justifyContent: 'center', alignItems: 'center',
    backgroundColor: '#0d1b2a',
    borderRightWidth: 1, borderRightColor: 'rgba(0,168,107,0.3)',
  },
  rowNumText: { color: '#4a7fa5', fontSize: 11 },

  dataRow: {
    flexDirection: 'row',
    borderBottomWidth: 1, borderBottomColor: 'rgba(255,255,255,0.05)',
  },
  totalsRow: {
    borderTopWidth: 2, borderTopColor: 'rgba(0,168,107,0.5)',
  },
  cell: {
    height: 38, justifyContent: 'center',
    borderRightWidth: 1, borderRightColor: 'rgba(255,255,255,0.08)',
    paddingHorizontal: 4,
  },
  cellSelected: {
    borderWidth: 2, borderColor: '#00A86B',
    backgroundColor: 'rgba(0,168,107,0.08)',
  },
  cellText: { color: '#E8F4F8', fontSize: 13, textAlign: 'right' },
  cellInput: {
    color: '#E8F4F8', fontSize: 13, flex: 1,
    paddingVertical: 2,
  },

  filterOverlay: {
    position: 'absolute', top: 0, left: 0, right: 0, bottom: 0,
    backgroundColor: 'rgba(0,0,0,0.6)',
    justifyContent: 'center', alignItems: 'center',
  },
  filterBox: {
    backgroundColor: '#0d1b2a', borderRadius: 12, padding: 16,
    minWidth: 220,
    borderWidth: 1, borderColor: 'rgba(0,168,107,0.3)',
  },
  filterTitle: { color: '#00A86B', fontWeight: 'bold', fontSize: 15, marginBottom: 10 },
  filterItem: { paddingVertical: 10, borderBottomWidth: 1, borderBottomColor: 'rgba(255,255,255,0.07)' },
  filterItemText: { color: '#E8F4F8', fontSize: 14 },

  actionBar: {
    flexDirection: 'row',
    backgroundColor: '#0d1b2a',
    borderTopWidth: 1, borderTopColor: 'rgba(0,168,107,0.3)',
    padding: 8, gap: 6,
  },
  actionBtn: {
    flex: 1, backgroundColor: '#005a30', borderRadius: 8,
    paddingVertical: 10, alignItems: 'center',
  },
  actionBtnText: { color: '#fff', fontSize: 12, fontWeight: '600' },
});
