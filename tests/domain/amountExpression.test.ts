import { describe, expect, it } from 'vitest';
import { evaluateAmountExpression } from '../../src/domain/amountExpression';

describe('evaluateAmountExpression', () => {
  it('evaluates plain numbers and comma decimals', () => {
    expect(evaluateAmountExpression('12.5')).toEqual({
      value: 12.5,
      isExpression: false,
    });
    expect(evaluateAmountExpression('1,75')).toEqual({
      value: 1.75,
      isExpression: false,
    });
  });

  it('evaluates addition and arithmetic expressions with precedence', () => {
    expect(evaluateAmountExpression('1.7+2')).toEqual({
      value: 3.7,
      isExpression: true,
    });
    expect(evaluateAmountExpression('1,7+2,3+4')).toEqual({
      value: 8,
      isExpression: true,
    });
    expect(evaluateAmountExpression('10+2*3')).toEqual({
      value: 16,
      isExpression: true,
    });
    expect(evaluateAmountExpression('90/3')).toEqual({
      value: 30,
      isExpression: true,
    });
  });

  it('handles division by zero and incomplete expressions safely', () => {
    expect(evaluateAmountExpression('10/0').error).toBe('Division by zero');
    expect(evaluateAmountExpression('1.7+').value).toBeNull();
    expect(evaluateAmountExpression('').value).toBeNull();
  });

  it('handles US thousands separators and European decimal formats accurately', () => {
    expect(evaluateAmountExpression('1,200')).toEqual({
      value: 1200,
      isExpression: false,
    });
    expect(evaluateAmountExpression('1,200,000')).toEqual({
      value: 1200000,
      isExpression: false,
    });
    expect(evaluateAmountExpression('1,234.56 + 12,50')).toEqual({
      value: 1247.06,
      isExpression: true,
    });
    expect(evaluateAmountExpression('1.234,56')).toEqual({
      value: 1234.56,
      isExpression: false,
    });
    expect(evaluateAmountExpression('1.200.000')).toEqual({
      value: 1200000,
      isExpression: false,
    });
    expect(evaluateAmountExpression('1.200.000,50')).toEqual({
      value: 1200000.5,
      isExpression: false,
    });
  });

  it('rejects malformed comma/dot sequences instead of silently concatenating digits', () => {
    expect(evaluateAmountExpression('12,,50').value).toBeNull();
    expect(evaluateAmountExpression('12,,50').error).toBe('Invalid number');
    expect(evaluateAmountExpression('10,50,').value).toBeNull();
    expect(evaluateAmountExpression('10,50,').error).toBe('Invalid number');
    expect(evaluateAmountExpression('12..50').value).toBeNull();
    expect(evaluateAmountExpression('1.2.3').value).toBeNull();
  });

  it('rounds IEEE-754 edge cases accurately, normalizes -0 to 0, and guards overflow', () => {
    expect(evaluateAmountExpression('1.005').value).toBe(1.01);
    expect(evaluateAmountExpression('-1.005').value).toBe(-1.01);
    expect(evaluateAmountExpression('35.855').value).toBe(35.86);

    const negZero = evaluateAmountExpression('-0.001');
    expect(negZero.value).toBe(0);
    expect(Object.is(negZero.value, -0)).toBe(false);

    const zeroMul = evaluateAmountExpression('0 * -5');
    expect(zeroMul.value).toBe(0);
    expect(Object.is(zeroMul.value, -0)).toBe(false);

    const overflow = evaluateAmountExpression('999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999 * 10');
    expect(overflow.value).toBeNull();
    expect(overflow.error).toBeDefined();
  });

  it('supports Unicode operators (×, ÷, −, –) and parentheses with validation', () => {
    expect(evaluateAmountExpression('10 × 2')).toEqual({
      value: 20,
      isExpression: true,
    });
    expect(evaluateAmountExpression('15 ÷ 4')).toEqual({
      value: 3.75,
      isExpression: true,
    });
    expect(evaluateAmountExpression('10 − 3 – 2')).toEqual({
      value: 5,
      isExpression: true,
    });
    expect(evaluateAmountExpression('(10 + 5) / 2')).toEqual({
      value: 7.5,
      isExpression: true,
    });
    expect(evaluateAmountExpression('2 * (3 + 4)')).toEqual({
      value: 14,
      isExpression: true,
    });
    expect(evaluateAmountExpression('((2 + 3) × (4 − 1)) ÷ 3')).toEqual({
      value: 5,
      isExpression: true,
    });
    expect(evaluateAmountExpression('-(10 + 5)')).toEqual({
      value: -15,
      isExpression: true,
    });

    expect(evaluateAmountExpression('(10 + 5').value).toBeNull();
    expect(evaluateAmountExpression('(10 + 5').error).toBe('Unbalanced parentheses');
    expect(evaluateAmountExpression('10 + 5)').value).toBeNull();
    expect(evaluateAmountExpression('10 + 5)').error).toBe('Unbalanced parentheses');
    expect(evaluateAmountExpression('()').value).toBeNull();
    expect(evaluateAmountExpression('()').error).toBe('Empty parentheses');
  });
});
