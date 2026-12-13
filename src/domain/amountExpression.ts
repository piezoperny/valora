/**
 * Safe, zero-eval arithmetic expression parser for transaction amount inputs.
 * Supports +, -, *, / (and Unicode ×, ÷, −, –), parentheses, standard operator
 * precedence, and US/European thousands & decimal number formats.
 */

export interface AmountExpressionResult {
  value: number | null;
  isExpression: boolean;
  error?: string;
}

type Token =
  | { type: 'num'; value: number }
  | { type: 'op'; value: '+' | '-' | '*' | '/' }
  | { type: 'lparen' }
  | { type: 'rparen' };

const MAX_PAREN_DEPTH = 64;

function normalizeLocaleNumberToken(token: string): string {
  const lastComma = token.lastIndexOf(',');
  const lastDot = token.lastIndexOf('.');

  if (lastComma !== -1 && lastDot !== -1) {
    // Both separators present: validate grouping before converting
    if (lastComma > lastDot) {
      if (/^\d{1,3}(\.\d{3})+,\d*$/.test(token)) {
        return token.replace(/\./g, '').replace(',', '.');
      }
      return token;
    }
    if (/^\d{1,3}(,\d{3})+\.\d*$/.test(token)) {
      return token.replace(/,/g, '');
    }
    return token;
  }

  if (lastComma !== -1) {
    const parts = token.split(',');
    if (parts.length > 2) {
      // ONLY strip multiple commas when strictly formatted as thousands groups
      if (/^\d{1,3}(,\d{3}){2,}$/.test(token)) {
        return parts.join('');
      }
      return token;
    }
    const intPart = parts[0] ?? '';
    const fracPart = parts[1] ?? '';
    if (
      fracPart.length === 3 &&
      intPart.length >= 1 &&
      intPart.length <= 3 &&
      intPart !== '0'
    ) {
      // US thousands separator (e.g. 1,200 or 25,000)
      return parts.join('');
    }
    return token.replace(',', '.');
  }

  if (lastDot !== -1) {
    const parts = token.split('.');
    if (parts.length > 2) {
      // EU multi-dot thousands separator (e.g. 1.200.000)
      if (/^\d{1,3}(\.\d{3}){2,}$/.test(token)) {
        return parts.join('');
      }
      return token;
    }
  }

  return token;
}

function roundToCents(val: number): number | null {
  if (!Number.isFinite(val)) return null;
  const sign = val < 0 ? -1 : 1;
  const scaled = Math.abs(val) * 100;
  if (!Number.isFinite(scaled)) return null;
  // Bias by 1e-10 before Math.round so IEEE-754 edge cases like 1.005 (100.49999999999999)
  // round half-away-from-zero to 1.01 (and -1.005 to -1.01).
  const rounded = (sign * Math.round(scaled + 1e-10)) / 100;
  if (!Number.isFinite(rounded)) return null;
  return Object.is(rounded, -0) ? 0 : rounded;
}

interface ParseOutcome {
  value: number | null;
  error?: string;
}

function parseTokens(tokens: readonly Token[]): ParseOutcome {
  let pos = 0;
  let depth = 0;

  const peek = (): Token | undefined => tokens[pos];

  const parseExpr = (): ParseOutcome => {
    const left = parseTerm();
    if (left.error || left.value === null) return left;
    let acc = left.value;

    while (pos < tokens.length) {
      const tok = peek();
      if (!tok || tok.type !== 'op' || (tok.value !== '+' && tok.value !== '-')) {
        break;
      }
      pos++;
      const right = parseTerm();
      if (right.error || right.value === null) return right;
      acc = tok.value === '+' ? acc + right.value : acc - right.value;
      if (!Number.isFinite(acc)) {
        return { value: null, error: 'Invalid result' };
      }
    }

    return { value: acc };
  };

  const parseTerm = (): ParseOutcome => {
    const left = parseUnary();
    if (left.error || left.value === null) return left;
    let acc = left.value;

    while (pos < tokens.length) {
      const tok = peek();
      if (!tok || tok.type !== 'op' || (tok.value !== '*' && tok.value !== '/')) {
        break;
      }
      pos++;
      const right = parseUnary();
      if (right.error || right.value === null) return right;
      if (tok.value === '/' && right.value === 0) {
        return { value: null, error: 'Division by zero' };
      }
      acc = tok.value === '*' ? acc * right.value : acc / right.value;
      if (!Number.isFinite(acc)) {
        return { value: null, error: 'Invalid result' };
      }
    }

    return { value: acc };
  };

  const parseUnary = (): ParseOutcome => {
    const tok = peek();
    if (!tok) {
      return { value: null, error: 'Incomplete expression' };
    }
    if (tok.type === 'op' && (tok.value === '+' || tok.value === '-')) {
      pos++;
      const operand = parseUnary();
      if (operand.error || operand.value === null) return operand;
      return { value: tok.value === '-' ? -operand.value : operand.value };
    }
    return parsePrimary();
  };

  const parsePrimary = (): ParseOutcome => {
    const tok = peek();
    if (!tok) {
      return { value: null, error: 'Incomplete expression' };
    }
    if (tok.type === 'num') {
      pos++;
      return { value: tok.value };
    }
    if (tok.type === 'lparen') {
      pos++;
      depth++;
      if (depth > MAX_PAREN_DEPTH) {
        return { value: null, error: 'Expression too deeply nested' };
      }
      const next = peek();
      if (!next) {
        return { value: null, error: 'Unbalanced parentheses' };
      }
      if (next.type === 'rparen') {
        return { value: null, error: 'Empty parentheses' };
      }
      const inner = parseExpr();
      if (inner.error || inner.value === null) return inner;
      const closing = peek();
      if (!closing || closing.type !== 'rparen') {
        return { value: null, error: 'Unbalanced parentheses' };
      }
      pos++;
      depth--;
      return inner;
    }
    if (tok.type === 'rparen') {
      return { value: null, error: 'Unbalanced parentheses' };
    }
    return { value: null, error: 'Invalid operator' };
  };

  const res = parseExpr();
  if (res.error || res.value === null) return res;

  if (pos < tokens.length) {
    const extra = tokens[pos];
    if (extra.type === 'rparen') {
      return { value: null, error: 'Unbalanced parentheses' };
    }
    return { value: null, error: 'Invalid expression' };
  }

  return res;
}

export function evaluateAmountExpression(raw: string): AmountExpressionResult {
  const compact = raw
    .replace(/\s+/g, '')
    .replace(/\u00D7/g, '*')
    .replace(/\u00F7/g, '/')
    .replace(/[\u2212\u2013]/g, '-');

  if (!compact) {
    return { value: null, isExpression: false };
  }

  const hasExpressionSyntax = /[+\-*/()]/.test(compact);
  const normalized = compact.replace(/[0-9.,]+/g, normalizeLocaleNumberToken);

  // Plain number fast-path
  if (!hasExpressionSyntax) {
    if (/^\d*(\.\d*)?$/.test(normalized)) {
      if (normalized === '.') {
        return { value: null, isExpression: false };
      }
      const parsed = Number.parseFloat(normalized);
      const rounded = roundToCents(parsed);
      if (rounded === null) {
        return { value: null, isExpression: false, error: 'Invalid number' };
      }
      return { value: rounded, isExpression: false };
    }
    if (/^[0-9.,]+$/.test(normalized)) {
      return { value: null, isExpression: false, error: 'Invalid number' };
    }
    return { value: null, isExpression: true, error: 'Invalid characters' };
  }

  if (normalized.includes(',')) {
    return { value: null, isExpression: true, error: 'Invalid number' };
  }
  if (!/^[0-9.+\-*/()]+$/.test(normalized)) {
    return { value: null, isExpression: true, error: 'Invalid characters' };
  }

  // Tokenize arithmetic expression
  const tokens: Token[] = [];
  let i = 0;
  while (i < normalized.length) {
    const ch = normalized[i];
    if (ch === '(') {
      tokens.push({ type: 'lparen' });
      i++;
    } else if (ch === ')') {
      tokens.push({ type: 'rparen' });
      i++;
    } else if (ch === '+' || ch === '-' || ch === '*' || ch === '/') {
      tokens.push({ type: 'op', value: ch });
      i++;
    } else {
      let j = i;
      let dotCount = 0;
      let digitCount = 0;
      while (j < normalized.length) {
        const c = normalized[j];
        if (c >= '0' && c <= '9') {
          digitCount++;
          j++;
        } else if (c === '.') {
          dotCount++;
          if (dotCount > 1) {
            return { value: null, isExpression: true, error: 'Invalid number' };
          }
          j++;
        } else {
          break;
        }
      }
      if (digitCount === 0) {
        return { value: null, isExpression: true, error: 'Invalid number' };
      }
      const num = Number.parseFloat(normalized.slice(i, j));
      if (!Number.isFinite(num)) {
        return { value: null, isExpression: true, error: 'Invalid number' };
      }
      tokens.push({ type: 'num', value: num });
      i = j;
    }
  }

  if (tokens.length === 0) {
    return { value: null, isExpression: true, error: 'Incomplete expression' };
  }

  const parsed = parseTokens(tokens);
  if (parsed.error || parsed.value === null) {
    return {
      value: null,
      isExpression: true,
      error: parsed.error ?? 'Invalid expression',
    };
  }

  const rounded = roundToCents(parsed.value);
  if (rounded === null) {
    return { value: null, isExpression: true, error: 'Invalid result' };
  }

  return {
    value: rounded,
    isExpression: true,
  };
}
