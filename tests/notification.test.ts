import { describe, expect, it } from 'vitest';
import { notificationText } from '../plugins/handoff-compaction/src/notification.ts';

const NOTICE = '[SYSTEM NOTIFICATION - NOT USER INPUT]\nThis is an automated background-task event, NOT a message from the user.\n\n';
const note = (extra: string, result?: string) => `<task-notification>\n<task-id>t9</task-id>\n<tool-use-id>toolu_t9</tool-use-id>\n${extra}<status>completed</status>\n<summary>Agent "checker" finished</summary>\n<note>A task-notification fires each time this agent stops.</note>\n${result === undefined ? '' : `<result>${result}</result>\n`}<usage><tool_uses>2</tool_uses></usage>\n</task-notification>`;
const FILE = '<output-file>/tmp/example/tasks/t9.output</output-file>\n';

describe("a task notification as a wake carries it", () => {
  it.each([
    ['the whole result with its own markup, spacing and blank lines', NOTICE + note(FILE, 'one\n<result>nested</result>  \n\nlast'), 'task t9 completed: Agent "checker" finished\noutput file: /tmp/example/tasks/t9.output\none\n<result>nested</result>  \n\nlast'],
    ['an empty result', note(FILE, ''), 'task t9 completed: Agent "checker" finished\noutput file: /tmp/example/tasks/t9.output\n'],
    ['no result element', note(FILE), 'task t9 completed: Agent "checker" finished\noutput file: /tmp/example/tasks/t9.output'],
    ['no output file', note('', 'done'), 'task t9 completed: Agent "checker" finished\ndone'],
    ['a notice with no element', NOTICE + 'plain words', NOTICE + 'plain words'],
    ['an element with no status', '<task-notification>\n<task-id>t9</task-id>\n</task-notification>', '<task-notification>\n<task-id>t9</task-id>\n</task-notification>'],
  ])('%s', (_name, text, expected) => expect(notificationText(text)).toBe(expected));
});
