/** One prompt a party received, as the plugin keeps it for a session: the user's message, the brief or a coordinator's message. */
export type ForwardCompactionPrompt = { kind: 'user' | 'received' | 'brief'; at: number; text: string; command?: string; origin?: string; description?: string; subagentType?: string; spawnedBy?: string };

/** One skill a party loaded, as the plugin keeps it for a session: its latest text. */
export type ForwardCompactionSkill = { at: number; skill: string; text: string; how: 'skill-tool' | 'typed-command' | 'preload' | 'ambiguous'; source?: string; path?: string; keep?: true; description?: string };

/** One standing order the previous build kept for a party, read once to seed its numbered orders (orders.ts `keptOrders`); nothing writes it any more. */
export type ForwardCompactionOrder = { order: string };

/** A party's last ignore judgement and the model it was made on, so a plugin reload writes no `ignore` row for a judgement that holds. */
export type ForwardCompactionJudged = { judged: 'managed' | 'ignored' | 'unknown'; model: string | null };

/** What Claude Code measured of one forward_compaction call's request, and the skills its coming wake drops and carries (call-row.ts `CallMeasure`). */
export type ForwardCompactionCall = { output?: number; context?: number; skills?: { drops: string[]; carries: string[]; kept?: string[] } };

/** One install's card (wake-row.ts `WakeCard`). */
export type ForwardCompactionCard = { before?: number; after?: number; window?: number; items?: number; chars?: number; facts: number; storage: number; skills: string[] };

/** The messages the session's installs kept by handle (kept.ts `KeptCopiesTable`). */
export type ForwardCompactionCopies = { kept: [string, string[]][]; waiting: string[]; entries: string[] };

declare module 'claude-code' {
  interface PluginState {
    /** Each party's newest prompts, by `{session id}/{party}`, so a plugin reload does not lose them. */
    /** Each party's loaded skills, latest text per skill, by the same id. */
    /** The standing orders the previous build kept for each party, by the same id, read once to seed its numbered orders. */
    /** Each party's last ignore judgement, by the same id. */
    /** What each forward_compaction call's row draws beside its own props, by its key (call-row.ts `callKey`), the session's newest calls. */
    /** Each install's card, by its wake row's key (wake-row.ts `rowKey`), the session's newest installs. */
    /** The messages the session's installs kept by handle, so a kept copy draws nothing after a plugin reload too. */
    'forward-compaction': { prompts: StateFamily<ForwardCompactionPrompt[]>; skills: StateFamily<ForwardCompactionSkill[]>; orders: StateFamily<ForwardCompactionOrder[]>; judged: StateFamily<ForwardCompactionJudged>; calls: Record<string, ForwardCompactionCall>; cards: Record<string, ForwardCompactionCard>; copies: ForwardCompactionCopies };
  }
}
