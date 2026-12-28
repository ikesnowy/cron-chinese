/** 解析表达式所用的方言 */
export type CronDialect = 'crontab' | 'quartz';

/** cron 表达式的字段 */
export type CronField =
  | 'second'
  | 'minute'
  | 'hour'
  | 'dayOfMonth'
  | 'month'
  | 'dayOfWeek'
  | 'year';

// 错误原因本身，补上表达式等上下文后成为对外的 CronErrorDetail
type CronErrorCause =
  /** 字段数量不对 */
  | { kind: 'fieldCount'; actual: number }
  /** 存在无法解析的片段 */
  | { kind: 'invalidField'; field: CronField; raw: string }
  /** 存在无法识别的字段值 */
  | { kind: 'invalidValue'; field: CronField; raw: string }
  /** 步进值不是正整数 */
  | { kind: 'invalidStep'; field: CronField; raw: string }
  /** 区间起点大于终点 */
  | {
      kind: 'invalidRange';
      field: CronField;
      raw: string;
      start: number;
      end: number;
    }
  /** 取值超出字段定义域 */
  | {
      kind: 'outOfRange';
      field: CronField;
      raw: string;
      value: number;
      min: number;
      max: number;
    }
  /** 「周」字段中「第几个周几」的序数超出范围 */
  | {
      kind: 'invalidOrdinal';
      raw: string;
      value: number;
      min: number;
      max: number;
    };

interface CronErrorDetailBase {
  /** 出错的 cron 表达式 */
  cron: string;
  /** 解析该表达式所用的方言 */
  parser: CronDialect;
  /** 库内置的中文错误信息，未提供 formatError 时它就是 error.message */
  defaultMessage: string;
}

/** 错误详情：错误原因 + 表达式等上下文，按 kind 区分具体的错误类型 */
export type CronErrorDetail = CronErrorDetailBase & CronErrorCause;

export type CronErrorKind = CronErrorCause['kind'];

/**
 * 自定义错误信息：收到结构化的错误详情，返回值作为抛出的 CronParseError 的 message。
 */
export type CronErrorFormatter = (detail: CronErrorDetail) => string;

/**
 * humanizeCrontab / humanizeQuartz / humanizeCronInChinese 共用的选项。
 */
export interface HumanizeOptions {
  /**
   * 自定义错误信息：收到结构化的错误详情，返回值作为抛出的 CronParseError 的 message。
   * 返回 detail.defaultMessage 即可保留内置的中文信息。
   */
  formatError?: CronErrorFormatter;
}

/**
 * cron 表达式非法时抛出的错误。
 * message 可由 formatError 定制，detail 提供结构化的错误原因。
 */
export class CronParseError extends Error {
  readonly detail: CronErrorDetail;

  constructor(
    detail: CronErrorDetail,
    message: string = detail.defaultMessage,
  ) {
    super(message);
    this.name = 'CronParseError';
    this.detail = detail;
  }
}

const FIELD_LABELS: Record<CronField, string> = {
  second: '秒',
  minute: '分',
  hour: '时',
  dayOfMonth: '日',
  month: '月',
  dayOfWeek: '周',
  year: '年',
};

function defaultMessage(
  cron: string,
  parser: CronDialect,
  cause: CronErrorCause,
): string {
  const label = 'field' in cause ? `「${FIELD_LABELS[cause.field]}」字段` : '';
  switch (cause.kind) {
    case 'fieldCount':
      return parser === 'quartz'
        ? `Quartz cron 表达式需要 6 或 7 个字段（秒 分 时 日 月 周 [年]），实际为 ${cause.actual} 个：${cron}`
        : `crontab 表达式需要 5 个字段（分 时 日 月 周），实际为 ${cause.actual} 个：${cron}`;
    case 'invalidField':
      return `${label}中存在无法解析的片段："${cause.raw}"`;
    case 'invalidValue':
      return `${label}中存在无法识别的字段值："${cause.raw}"`;
    case 'invalidStep':
      return `${label}的步进值必须是正整数："${cause.raw}"`;
    case 'invalidRange':
      return `${label}的区间起点大于终点："${cause.raw}"`;
    case 'outOfRange':
      return `${label}值 ${cause.value} 超出范围 [${cause.min}, ${cause.max}]："${cause.raw}"`;
    case 'invalidOrdinal':
      return `「第几个周几」的序数取值范围是 [${cause.min}, ${cause.max}]："${cause.raw}"`;
  }
}

interface CronErrorContext {
  cron: string;
  parser: CronDialect;
  formatError: CronErrorFormatter | undefined;
}

// 解析是同步的：进入解析前由 withErrorContext 设置，深层的校验代码通过 fail() 取用，
// 不必把表达式和 formatError 逐层传参
let context: CronErrorContext | undefined;

/**
 * 在给定的错误上下文中执行解析，期间 fail() 抛出的错误会带上该上下文。
 */
export function withErrorContext<T>(
  errorContext: CronErrorContext,
  parse: () => T,
): T {
  const previous = context;
  context = errorContext;
  try {
    return parse();
  } finally {
    context = previous;
  }
}

/**
 * 抛出 CronParseError，message 经上下文中的 formatError 定制（若提供）。
 */
export function fail(cause: CronErrorCause): never {
  if (context === undefined) {
    throw new Error('fail() 只能在 withErrorContext 的回调中调用');
  }
  const { cron, parser, formatError } = context;
  const detail: CronErrorDetail = {
    ...cause,
    cron,
    parser,
    defaultMessage: defaultMessage(cron, parser, cause),
  };
  throw new CronParseError(
    detail,
    formatError?.(detail) ?? detail.defaultMessage,
  );
}
