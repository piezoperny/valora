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
  });
});
