import { describe, expect, it } from 'vitest';
import { attentionBlock, rewriteLines } from '../plugins/handoff-compaction/src/frontier-rewrite-text.ts';

describe('the over-sized frontier wording', () => {
  it('the ATTENTION block carries the owner\'s words, the limit in k tokens', () => {
    expect(attentionBlock('25k')).toBe(
      [
        '===== ATTENTION: FRONTIER OVER-SIZED =====',
        'Your frontier is over 25k tokens. handoff_compaction is disabled: at your next compaction, call frontier_rewrite and rewrite the frontier from scratch. Look around and gather all the data you need; make sure you miss and forget NOTHING.',
        'Get your shit together: lose no data when you compact the items, sort everything, keep the frontier efficient and clean.',
        'Your storage files stay as they are. Move most of what you do not need now into a storage file named in the frontier, and sort and tidy your storage files too.',
          'What stays in front of you stays whole: the objective, every order, every remaining step and every question on hold keep each condition, name, number and path they carry. The objective and the next step change only where the work since this wake changed them, never because the latest messages were about something else. Orders are copied, never rewritten: each order you hold goes in word for word, and only one the user lifted is left out. The goal is a frontier clearly under the limit, not the smallest one: finished work and findings are where the size goes, and only they move out.',
          'The call saves the frontier it replaces whole, every item under the number it has now, the earlier done items included; its result and your next wake name that file. It is the safety net, not the filing: what you will need again goes into the frontier or a storage file.',
        '=====',
      ].join('\n'),
    );
  });

  it('the rewrite receipt gives the whole frontier and each list old → new, and says when it is still over-sized', () => {
    const total = { before: { items: 9, tokens: '31,250' }, after: { items: 4, tokens: '9,000' } }, lists = [{ name: 'done' as const, before: { items: 9, tokens: '30,000' }, after: { items: 4, tokens: '8,000' } }];
    expect(rewriteLines(total, lists)).toEqual(['Frontier rewritten: 9 → 4 items, 31,250 → 9,000 tokens', 'done: 9 → 4 items, 30,000 → 8,000 tokens']);
    expect(rewriteLines(total, lists, { tokens: '9,000', limit: '8,000' }).at(-1)).toBe('Still over-sized: 9,000 tokens, over the 8,000 limit. It is stored as sent; your next compaction call is frontier_rewrite again.');
  });
});
