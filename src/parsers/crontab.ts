import type { CronField, HumanizeOptions } from '../errors';
import { fail, withErrorContext } from '../errors';
import { splitFields } from '../fields';

interface CronNode {
  raw: string;
  isAny: boolean;
  hasStepping: boolean;
  hasList: boolean;
  hasRange: boolean;
}

interface DatePart {
  dayInMonth: CronNode;
  month: CronNode;
  dayInWeek: CronNode;
  anyCount: number;
  text: string;
}

interface TimePart {
  hour: CronNode;
  minute: CronNode;
  anyCount: number;
  text: string;
}

/**
 * 将标准 Linux crontab（5 字段：分 时 日 月 周）表达式转换为中文描述。
 *
 * 表达式非法时抛出 CronParseError。
 */
export function humanizeCrontab(
  cron: string,
  options: HumanizeOptions = {},
): string {
  return withErrorContext(
    { cron, parser: 'crontab', formatError: options.formatError },
    () => parseCrontab(cron),
  );
}

function parseCrontab(cron: string): string {
  const tokens = splitFields(cron);
  if (tokens.length !== 5) {
    fail({ kind: 'fieldCount', actual: tokens.length });
  }
  // 先校验再翻译，避免非法取值被直接拼进描述（如「每周undefined」）
  CRONTAB_FIELD_OPTIONS.forEach((fieldOptions, index) => {
    validateField(tokens[index], fieldOptions);
  });

  const cronStruct = {
    time: {
      minute: compileNode(tokens[0]),
      hour: compileNode(tokens[1]),
      anyCount: 0,
      text: '',
    },
    date: {
      dayInMonth: compileNode(tokens[2]),
      month: compileNode(tokens[3]),
      dayInWeek: compileNode(tokens[4]),
      anyCount: 0,
      text: '',
    },
  };

  cronStruct.date = compileDatePart(cronStruct.date);
  cronStruct.time = compileTimePart(cronStruct.time);

  if (
    cronStruct.time.text[0] === '每' &&
    cronStruct.date.text.endsWith('每日')
  ) {
    cronStruct.date.text = cronStruct.date.text.slice(0, -'每日'.length);
  }

  return cronStruct.date.text + cronStruct.time.text;
}

// ---------- 校验：每个字段的片段语法与取值范围 ----------

interface CrontabFieldOptions {
  field: CronField; // 出错时用于指明是哪个字段
  min: number;
  max: number;
  names?: string[]; // names[i] 对应值 min + i
}

// 片段：* | 值 | 值-值，可带 /步进；逗号组合的片段逐个校验
const ITEM_PATTERN =
  /^(\*|\d+|[A-Za-z]{3})(?:-(\d+|[A-Za-z]{3}))?(?:\/(\d+))?$/;

function validateField(raw: string, options: CrontabFieldOptions): void {
  for (const item of raw.split(',')) {
    const match = ITEM_PATTERN.exec(item);
    if (match === null) {
      fail({ kind: 'invalidField', field: options.field, raw: item });
    }
    const [, startToken, endToken, stepToken] = match;
    const step = stepToken === undefined ? 1 : Number(stepToken);
    if (step < 1) {
      fail({ kind: 'invalidStep', field: options.field, raw: item });
    }
    if (startToken === '*') {
      // 「*/n」覆盖整个定义域，没有需要校验的取值
      continue;
    }

    const start = resolveValue(startToken, options);
    assertInRange(start, options, item);
    if (endToken === undefined) {
      continue;
    }

    const end = resolveValue(endToken, options);
    assertInRange(end, options, item);
    if (start > end) {
      fail({
        kind: 'invalidRange',
        field: options.field,
        raw: item,
        start,
        end,
      });
    }
  }
}

function resolveValue(token: string, options: CrontabFieldOptions): number {
  if (options.names !== undefined) {
    const index = options.names.indexOf(token.toUpperCase());
    if (index >= 0) {
      return options.min + index;
    }
  }
  const value = Number(token);
  if (Number.isNaN(value)) {
    fail({ kind: 'invalidValue', field: options.field, raw: token });
  }
  return value;
}

function assertInRange(
  value: number,
  options: CrontabFieldOptions,
  item: string,
): void {
  if (value < options.min || value > options.max) {
    fail({
      kind: 'outOfRange',
      field: options.field,
      raw: item,
      value,
      min: options.min,
      max: options.max,
    });
  }
}

function compileNode(raw: string): CronNode {
  return {
    raw,
    isAny: raw === '*',
    hasStepping: raw.indexOf('/') >= 0,
    hasList: raw.indexOf(',') >= 0,
    hasRange: raw.indexOf('-') >= 0,
  };
}

function compileDatePart(date: DatePart): DatePart {
  date.anyCount = [
    date.month.isAny,
    date.dayInMonth.isAny,
    date.dayInWeek.isAny,
  ].filter(Boolean).length;
  if (date.anyCount === 3) {
    date.text = '每日';
  } else if (date.anyCount === 2) {
    if (!date.month.isAny) {
      // X 月每日
      date.text = `${parseMonthToken(date.month.raw)}每日`;
    } else if (!date.dayInMonth.isAny) {
      // 每月 X 日
      date.text = `每月${parseDayInMonthToken(date.dayInMonth.raw)}`;
    } else {
      // 每周 X
      date.text = `每${parseDayInWeekToken(date.dayInWeek.raw)}`;
    }
  } else if (date.anyCount === 1) {
    if (date.month.isAny) {
      // 每月 X 日或周 X
      date.text = `每月${parseDayInMonthToken(date.dayInMonth.raw)}或${parseDayInWeekToken(date.dayInWeek.raw)}`;
    } else if (date.dayInMonth.isAny) {
      // X 月的每周 X
      date.text = `${parseMonthToken(date.month.raw)}的每${parseDayInWeekToken(date.dayInWeek.raw)}`;
    } else {
      // X 月 X 日
      date.text =
        parseMonthToken(date.month.raw) +
        parseDayInMonthToken(date.dayInMonth.raw);
    }
  } else {
    // X月X日或周X
    date.text = `${parseMonthToken(date.month.raw) + parseDayInMonthToken(date.dayInMonth.raw)}或${parseDayInWeekToken(date.dayInWeek.raw)}`;
  }

  return date;
}

function compileTimePart(time: TimePart): TimePart {
  time.anyCount = [time.hour.isAny, time.minute.isAny].filter(Boolean).length;
  if (time.anyCount === 2) {
    time.text = '每分钟';
  } else if (time.anyCount === 1) {
    if (time.hour.isAny) {
      if (time.minute.hasStepping) {
        const parts = time.minute.raw.split('/');
        if (time.minute.hasRange || time.minute.hasList) {
          time.text = `每小时的第${parts[0]}分钟（间隔${parts[1]}分钟）`;
        } else if (parts[0] === '*') {
          time.text = `每隔${parts[1]}分钟`;
        } else {
          time.text = `每小时的第${parts[0]}分钟起，每隔${parts[1]}分钟`;
        }
      } else {
        time.text = `每小时的第${time.minute.raw}分钟`;
      }
    } else {
      if (time.hour.hasStepping) {
        const parts = time.hour.raw.split('/');
        if (time.hour.hasRange || time.hour.hasList) {
          time.text = `${parts[0]}时的每一分钟（间隔${parts[1]}小时）`;
        } else if (parts[0] === '*') {
          time.text = `每隔${parts[1]}小时`;
        } else {
          time.text = `${parts[0]}时起，每隔${parts[1]}小时`;
        }
      } else {
        time.text = `${time.hour.raw}时的每一分钟`;
      }
    }
  } else {
    if (time.hour.hasStepping || time.minute.hasStepping) {
      let hourString: string;
      if (time.hour.hasStepping) {
        const parts = time.hour.raw.split('/');
        if (time.hour.hasList || time.hour.hasRange) {
          hourString = `${parts[0]}时（间隔${parts[1]}小时）`;
        } else if (parts[0] === '*') {
          hourString = `每${parts[1]}小时`;
        } else {
          hourString = `${parts[0]}时起，每隔${parts[1]}小时`;
        }
      } else {
        hourString = `${time.hour.raw}时`;
      }

      let minuteString: string;
      if (time.minute.hasStepping) {
        const parts = time.minute.raw.split('/');
        if (time.minute.hasRange || time.minute.hasList) {
          minuteString = `第${parts[0]}分钟（间隔${parts[1]}分钟）`;
        } else if (parts[0] === '*') {
          minuteString = `每${parts[1]}分钟`;
        } else {
          minuteString = `第${parts[0]}分钟起，每隔${parts[1]}分钟`;
        }
      } else {
        minuteString = `第${time.minute.raw}分钟`;
      }

      time.text = `${hourString}的${minuteString}`;
      return time;
    }

    if (!time.hour.hasList && !time.hour.hasRange) {
      if (!time.minute.hasList) {
        if (time.minute.hasRange) {
          // XX:XX - XX:YY
          const minuteRange = time.minute.raw.split('-');
          time.text = `${time.hour.raw.padStart(2, '0')}:${minuteRange[0].padStart(2, '0')}-${time.hour.raw.padStart(2, '0')}:${minuteRange[1].padStart(2, '0')}`;
        } else {
          // XX:XX
          time.text = `${time.hour.raw.padStart(2, '0')}:${time.minute.raw.padStart(2, '0')}`;
        }
      } else {
        time.text = `${time.hour.raw}时的第${time.minute.raw}分钟`;
      }
    } else {
      time.text = `${time.hour.raw}时的第${time.minute.raw}分钟`;
    }
  }

  return time;
}

function parseMonthToken(month: string): string {
  // replace month name if any
  monthMap.forEach((x, i) => {
    month = month.replace(x, (i + 1).toString());
  });
  if (month.indexOf('/') >= 0) {
    const parts = month.split('/');
    if (parts[0] === '*') {
      return `每${parts[1]}个月`;
    } else if (parts[0].indexOf('-') >= 0 || parts[0].indexOf(',') >= 0) {
      return `${parts[0]}月每${parts[1]}个月`;
    } else {
      return `${parts[0]}月起每${parts[1]}个月`;
    }
  }

  return `${month}月`;
}

function parseDayInMonthToken(dayInMonth: string): string {
  if (dayInMonth.indexOf('/') >= 0) {
    const parts = dayInMonth.split('/');
    if (parts[0] === '*') {
      return `每${parts[1]}日`;
    }
    // 单一起点的步进与 quartz 引擎保持一致：「3日起，每隔2日」比「3日（间隔2日）」直观；
    // 带区间的起点保留括号形式，明确的范围让「（间隔N日）」含义足够清楚
    const isSingleStart =
      parts[0].indexOf('-') < 0 && parts[0].indexOf(',') < 0;
    return isSingleStart
      ? `${parts[0]}日起，每隔${parts[1]}日`
      : `${parts[0]}日（间隔${parts[1]}日）`;
  }
  return `${dayInMonth}日`;
}

function parseDayInWeekToken(dayInWeek: string): string {
  dayInWeekMap.forEach((x, i) => {
    dayInWeek = dayInWeek.replace(x, i.toString());
  });
  if (dayInWeek.indexOf('/') >= 0) {
    // 周字段只有 0-6,步进直接展开成具体周几列表,避免「每2周」与隔周语义冲突
    return `周${expandDayInWeekStepping(dayInWeek)
      .map((i) => dayInWeekNameMap[i])
      .join('、')}`;
  }
  if (dayInWeek.indexOf(',') >= 0) {
    if (dayInWeek.indexOf('-') < 0) {
      // 周三、四、六
      return `周${dayInWeek
        .split(',')
        .map((x) => dayInWeekNameMap[Number(x)])
        .join('、')}`;
    }

    return dayInWeek
      .split(',')
      .map((x) => parseDayInWeekToken(x))
      .join(',');
  }

  if (dayInWeek.indexOf('-') >= 0) {
    // 0-7 与 0-6 等价（0 和 7 都表示周日），收敛成 0-6 避免「周日~周日」
    const normalized = dayInWeek.replace('0-7', '0-6');
    return normalized
      .split('-')
      .map((x) => parseDayInWeekToken(x))
      .join('~');
  }

  return `周${dayInWeekNameMap[Number(dayInWeek)]}`;
}

function expandDayInWeekStepping(spec: string): number[] {
  const [rangePart, stepPart] = spec.split('/');
  const step = Number(stepPart);
  let start: number, end: number;
  if (rangePart === '*') {
    start = 0;
    end = 6;
  } else if (rangePart.indexOf('-') >= 0) {
    const bounds = rangePart.split('-');
    start = Number(bounds[0]);
    end = Number(bounds[1]);
  } else {
    // m/n 表示从 m 起到周末(6)，7 与 0 等价
    start = Number(rangePart) % 7;
    end = 6;
  }

  const indices: number[] = [];
  for (let v = start; v <= end; v += step) {
    // 覆盖到 7（周日）时折回 0，并去重避免「周日、日」
    const day = v % 7;
    if (!indices.includes(day)) {
      indices.push(day);
    }
  }
  return indices;
}

// Linux crontab 的周字段允许 0-7，0 和 7 都表示周日
const dayInWeekNameMap: string[] = [
  '日',
  '一',
  '二',
  '三',
  '四',
  '五',
  '六',
  '日',
];
const DAY_IN_WEEK_NAMES = ['SUN', 'MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT'];
const MONTH_NAMES = [
  'JAN',
  'FEB',
  'MAR',
  'APR',
  'MAY',
  'JUN',
  'JUL',
  'AUG',
  'SEP',
  'OCT',
  'NOV',
  'DEC',
];
const dayInWeekMap: RegExp[] = DAY_IN_WEEK_NAMES.map(
  (x) => new RegExp(x, 'ig'),
);
const monthMap: RegExp[] = MONTH_NAMES.map((x) => new RegExp(x, 'ig'));

// 「分 时 日 月 周」各字段的取值范围，顺序与表达式字段一致
const CRONTAB_FIELD_OPTIONS: CrontabFieldOptions[] = [
  { field: 'minute', min: 0, max: 59 },
  { field: 'hour', min: 0, max: 23 },
  { field: 'dayOfMonth', min: 1, max: 31 },
  { field: 'month', min: 1, max: 12, names: MONTH_NAMES },
  { field: 'dayOfWeek', min: 0, max: 7, names: DAY_IN_WEEK_NAMES },
];
