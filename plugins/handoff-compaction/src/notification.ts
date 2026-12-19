// A task notification, the report a background child or task sends its parent, as a wake carries it: Claude Code wraps
// each in fixed text (a "[SYSTEM NOTIFICATION - NOT USER INPUT]" notice, a `<note>`, the tool-use id and usage) that
// repeats around every report; the wake keeps what the report says.

const field = (text: string, tag: string): string | undefined => new RegExp(`<${tag}>([\\s\\S]*?)</${tag}>`).exec(text)?.[1];

/**
 * The report of a delivered row whose recorded origin is `task-notification`: its task id, status, summary, output file and the
 * whole result, byte for byte; the fixed notice text, the note, the tool-use id and the usage are left out. A row that is
 * no notification element (none of the task id, status or summary found) is returned as it is.
 */
export function notificationText(text: string): string {
  const start = text.indexOf('<task-notification>'), end = text.lastIndexOf('</task-notification>');
  if (start < 0 || end < start) return text;
  const body = text.slice(start, end), open = body.indexOf('<result>'), close = body.lastIndexOf('</result>');
  const head = open < 0 ? body : body.slice(0, open), result = open < 0 || close < open ? undefined : body.slice(open + '<result>'.length, close);
  const id = field(head, 'task-id'), status = field(head, 'status'), summary = field(head, 'summary'), file = field(head, 'output-file');
  if (id === undefined || status === undefined || summary === undefined) return text;
  return [`task ${id} ${status}: ${summary}`, ...(file === undefined ? [] : [`output file: ${file}`]), ...(result === undefined ? [] : [result])].join('\n');
}
