/**
 * Safe, zero-eval arithmetic expression parser for transaction amount inputs.
 * Supports +, -, *, / with standard operator precedence and comma/dot decimals.
 */

export interface AmountExpressionResult {
  value: number | null;
  isExpression: boolean;
  error?: string;
}

type Token =
  | { type: 'num'; value: number }
  | { type: 'op'; value: '+' | '-' | '*' | '/' };

function normalizeLocaleNumberToken(token: string): string {
  const lastComma = token.lastIndexOf(',');
  const lastDot = token.lastIndexOf('.');
  if (lastComma !== -1 && lastDot !== -1) {
    // Both present: last separator is decimal
    if (lastComma > lastDot) {
      return token.replace(/\./g, '').replace(',', '.');
    }
    return token.replace(/,/g, '');
  }
  if (lastComma !== -1) {
    const parts = token.split(',');
    if (parts.length > 2) {
      // Multiple commas -> thousands separators (e.g. 1,200,000)
      return parts.join('');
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
  return token;
}

export function evaluateAmountExpression(raw: string): AmountExpressionResult {
  const compact = raw.replace(/\s+/g, '');
  if (!compact) {
    return { value: null, isExpression: false };
  }
  const normalized = compact.replace(/[0-9.,]+/g, normalizeLocaleNumberToken);

  // Plain number fast-path
  if (/^\d*(\.\d*)?$/.test(normalized)) {
    if (normalized === '.') {
      return { value: null, isExpression: false };
    }
    const parsed = Number.parseFloat(normalized);
    if (!Number.isFinite(parsed)) {
      return { value: null, isExpression: false, error: 'Invalid number' };
    }
    return { value: Math.round(parsed * 100) / 100, isExpression: false };
  }

  // Tokenize arithmetic expression
  if (!/^[0-9.+\-*/]+$/.test(normalized)) {
    return { value: null, isExpression: true, error: 'Invalid characters' };
  }

  const tokens: Token[] = [];
  let i = 0;
  while (i < normalized.length) {
    const ch = normalized[i];
    if (ch === '+' || ch === '-' || ch === '*' || ch === '/') {
      // Allow leading unary +/- only at start or right after another operator
      const prev = tokens[tokens.length - 1];
      if ((ch === '+' || ch === '-') && (!prev || prev.type === 'op')) {
        // Read signed number
        let j = i + 1;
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
          return { value: null, isExpression: true, error: 'Incomplete expression' };
        }
        const num = Number.parseFloat(normalized.slice(i, j));
        tokens.push({ type: 'num', value: num });
        i = j;
        continue;
      }

      if (!prev || prev.type === 'op') {
        return { value: null, isExpression: true, error: 'Invalid operator' };
      }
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
      tokens.push({ type: 'num', value: num });
      i = j;
    }
  }

  if (tokens.length === 0 || tokens[tokens.length - 1].type === 'op') {
    return { value: null, isExpression: true, error: 'Incomplete expression' };
  }

  // Pass 1: * and /
  const addSubTokens: Token[] = [];
  let idx = 0;
  while (idx < tokens.length) {
    const tok = tokens[idx];
    if (tok.type === 'op' && (tok.value === '*' || tok.value === '/')) {
      const left = addSubTokens.pop();
      const right = tokens[idx + 1];
      if (!left || left.type !== 'num' || !right || right.type !== 'num') {
        return { value: null, isExpression: true, error: 'Invalid expression' };
      }
      if (tok.value === '/' && right.value === 0) {
        return { value: null, isExpression: true, error: 'Division by zero' };
      }
      const res =
        tok.value === '*' ? left.value * right.value : left.value / right.value;
      if (!Number.isFinite(res)) {
        return { value: null, isExpression: true, error: 'Invalid result' };
      }
      addSubTokens.push({ type: 'num', value: res });
      idx += 2;
    } else {
      addSubTokens.push(tok);
      idx++;
    }
  }

  // Pass 2: + and -
  const first = addSubTokens[0];
  if (!first || first.type !== 'num') {
    return { value: null, isExpression: true, error: 'Invalid expression' };
  }
  let acc = first.value;
  for (let k = 1; k < addSubTokens.length; k += 2) {
    const op = addSubTokens[k];
    const rhs = addSubTokens[k + 1];
    if (!op || op.type !== 'op' || !rhs || rhs.type !== 'num') {
      return { value: null, isExpression: true, error: 'Invalid expression' };
    }
    acc = op.value === '+' ? acc + rhs.value : acc - rhs.value;
  }

  if (!Number.isFinite(acc)) {
    return { value: null, isExpression: true, error: 'Invalid result' };
  }

  return {
    value: Math.round(acc * 100) / 100,
    isExpression: true,
  };
}
