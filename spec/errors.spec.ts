import { describe, expect, it } from 'vitest';
import {
  CronParseError,
  humanizeCronInChinese,
  humanizeCrontab,
  humanizeQuartz,
} from '../src';

function catchError(run: () => string): CronParseError {
  try {
    run();
  } catch (error) {
    if (error instanceof CronParseError) {
      return error;
    }
    throw error;
  }
  throw new Error('expected a CronParseError');
}

// crontab 模式与 Quartz 一样校验字段数量与取值范围，非法输入抛出 CronParseError，
// 不再输出「每周undefined」这类把非法取值直接拼进去的描述。
describe('crontab validation', () => {
  it('rejects wrong field count', () => {
    expect(() => humanizeCronInChinese('0 0 * *')).toThrow(
      'crontab 表达式需要 5 个字段（分 时 日 月 周），实际为 4 个：0 0 * *',
    );
    expect(() => humanizeCrontab('0 0 * * * *')).toThrow(/实际为 6 个/);
    expect(() => humanizeCronInChinese('')).toThrow(/实际为 0 个/);
  });

  it('rejects out-of-range values of every field', () => {
    expect(() => humanizeCronInChinese('60 * * * *')).toThrow(
      '「分」字段值 60 超出范围 [0, 59]："60"',
    );
    expect(() => humanizeCronInChinese('0 24 * * *')).toThrow(
      '「时」字段值 24 超出范围 [0, 23]："24"',
    );
    expect(() => humanizeCronInChinese('0 0 32 * *')).toThrow(
      '「日」字段值 32 超出范围 [1, 31]："32"',
    );
    expect(() => humanizeCronInChinese('0 0 0 * *')).toThrow(
      '「日」字段值 0 超出范围 [1, 31]："0"',
    );
    expect(() => humanizeCronInChinese('0 0 * 13 *')).toThrow(
      '「月」字段值 13 超出范围 [1, 12]："13"',
    );
    expect(() => humanizeCronInChinese('0 0 * * 8')).toThrow(
      '「周」字段值 8 超出范围 [0, 7]："8"',
    );
  });

  it('rejects out-of-range values inside lists and ranges', () => {
    expect(() => humanizeCronInChinese('0 0 1,32 * *')).toThrow(
      '「日」字段值 32 超出范围 [1, 31]："32"',
    );
    expect(() => humanizeCronInChinese('0 0 * * SAT-8')).toThrow(
      '「周」字段值 8 超出范围 [0, 7]："SAT-8"',
    );
  });

  it('rejects non-positive step', () => {
    expect(() => humanizeCronInChinese('*/0 * * * *')).toThrow(
      '「分」字段的步进值必须是正整数："*/0"',
    );
    expect(() => humanizeCronInChinese('0 0 1-10/0 * *')).toThrow(
      /步进值必须是正整数/,
    );
  });

  it('rejects unparseable segments', () => {
    expect(() => humanizeCronInChinese('0 0 * * 6#3')).toThrow(
      '「周」字段中存在无法解析的片段："6#3"',
    );
    expect(() => humanizeCronInChinese('0 0 * * ?')).toThrow(/无法解析的片段/);
    expect(() => humanizeCronInChinese('0 0 L * *')).toThrow(/无法解析的片段/);
    expect(() => humanizeCronInChinese('1-2-3 * * * *')).toThrow(
      /无法解析的片段/,
    );
  });

  it('rejects names that do not belong to the field', () => {
    expect(() => humanizeCronInChinese('0 0 * XYZ *')).toThrow(
      '「月」字段中存在无法识别的字段值："XYZ"',
    );
    expect(() => humanizeCronInChinese('0 0 * MON *')).toThrow(
      /无法识别的字段值/,
    );
    expect(() => humanizeCronInChinese('0 0 * * JAN')).toThrow(
      /无法识别的字段值/,
    );
  });

  it('rejects reversed ranges', () => {
    expect(() => humanizeCronInChinese('0 23-2 * * *')).toThrow(
      '「时」字段的区间起点大于终点："23-2"',
    );
    expect(() => humanizeCronInChinese('0 0 * * SAT-SUN')).toThrow(
      /区间起点大于终点/,
    );
    expect(() => humanizeCronInChinese('0 0 * MAY-MAR *')).toThrow(
      /区间起点大于终点/,
    );
  });
});

describe('CronParseError', () => {
  it('carries structured detail', () => {
    const error = catchError(() => humanizeCronInChinese('0 0 * * 8'));
    expect(error.name).toBe('CronParseError');
    expect(error.detail).toEqual({
      kind: 'outOfRange',
      field: 'dayOfWeek',
      raw: '8',
      value: 8,
      min: 0,
      max: 7,
      cron: '0 0 * * 8',
      parser: 'crontab',
      defaultMessage: error.message,
    });
  });

  it('reports the field count for both dialects', () => {
    const crontab = catchError(() => humanizeCronInChinese('0 0 * *'));
    expect(crontab.detail).toMatchObject({
      kind: 'fieldCount',
      parser: 'crontab',
      actual: 4,
    });
    const quartz = catchError(() => humanizeQuartz('0 0 9'));
    expect(quartz.message).toBe(
      'Quartz cron 表达式需要 6 或 7 个字段（秒 分 时 日 月 周 [年]），实际为 3 个：0 0 9',
    );
  });

  it('names the field in quartz default messages', () => {
    expect(catchError(() => humanizeQuartz('0 0 9 ? * 8')).message).toBe(
      '「周」字段值 8 超出范围 [1, 7]："8"',
    );
    expect(catchError(() => humanizeQuartz('0 0 9 ? * XYZ')).message).toBe(
      '「周」字段中存在无法识别的字段值："XYZ"',
    );
    expect(catchError(() => humanizeQuartz('0 0 0 0/0 * ?')).message).toBe(
      '「日」字段的步进值必须是正整数："0/0"',
    );
    expect(catchError(() => humanizeQuartz('0 0 9-2 * * ?')).message).toBe(
      '「时」字段的区间起点大于终点："9-2"',
    );
    expect(catchError(() => humanizeQuartz('0 0 9 ? * 2#6')).message).toBe(
      '「第几个周几」的序数取值范围是 [1, 5]："2#6"',
    );
  });
});

describe('formatError', () => {
  it('customizes the message of crontab errors', () => {
    const error = catchError(() =>
      humanizeCronInChinese('0 0 * * 8', {
        formatError: (detail) =>
          detail.kind === 'outOfRange'
            ? `${detail.field} must be within [${detail.min}, ${detail.max}]`
            : detail.defaultMessage,
      }),
    );
    expect(error.message).toBe('dayOfWeek must be within [0, 7]');
    // 内置信息仍然可用
    expect(error.detail.defaultMessage).toBe(
      '「周」字段值 8 超出范围 [0, 7]："8"',
    );
  });

  it('customizes the message of quartz errors', () => {
    const error = catchError(() =>
      humanizeQuartz('0 0 9 ? * 8', { formatError: () => 'invalid cron' }),
    );
    expect(error.message).toBe('invalid cron');
    expect(error.detail.parser).toBe('quartz');
  });

  it('receives the whole expression', () => {
    const seen: string[] = [];
    catchError(() =>
      humanizeCronInChinese('*/0 * * * *', {
        formatError: (detail) => {
          seen.push(detail.cron);
          return detail.defaultMessage;
        },
      }),
    );
    expect(seen).toEqual(['*/0 * * * *']);
  });

  it('does not leak into later calls', () => {
    catchError(() =>
      humanizeCronInChinese('0 0 * * 8', { formatError: () => 'custom' }),
    );
    expect(catchError(() => humanizeCronInChinese('0 0 * * 8')).message).toBe(
      '「周」字段值 8 超出范围 [0, 7]："8"',
    );
  });
});
