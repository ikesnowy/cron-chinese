/**
 * 按任意空白（空格、制表符、换行等）切分 cron 表达式的字段。
 * 两种方言与自动识别共用同一套切分规则，避免对同一个表达式数出不同的字段数。
 */
export function splitFields(cron: string): string[] {
  const trimmed = cron.trim();
  return trimmed === '' ? [] : trimmed.split(/\s+/);
}
