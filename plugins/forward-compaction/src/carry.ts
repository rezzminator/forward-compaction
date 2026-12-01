// Which skills a wake carries whole and which it only lists. A skill or command is listed by name, description and
// source unless its file's frontmatter sets FRONTMATTER_KEEP or FORWARD_COMPACTION_KEEP_SKILLS names it (KEEP_ALL names
// every one), or the keep_skills of the call whose frontier the wake installs names it (keepOutcome, for that wake only).
// A skill carried whole fits Claude Code's own post-compaction limits (fitSkills); skillSplit splits them for the
// wake and the call's row alike.

import { andList } from './nudge';
import { kind } from './lists';

/** The frontmatter key that pins a skill or command whole in every wake: `forward-compaction-keep: true`. */
export const FRONTMATTER_KEEP = 'forward-compaction-keep';
/** The FORWARD_COMPACTION_KEEP_SKILLS name that pins every skill and command. */
export const KEEP_ALL = '*';

/** One skill's carried text: Claude Code's own 5,000 tokens a skill after compaction, at its 4 characters a token; a design budget in characters, never a measured token count. */
export const SKILL_MAX_CHARS = 20_000;
/** All carried skills together: Claude Code's own 25,000 tokens for skills after compaction, at its 4 characters a token; a design budget in characters, never a measured token count. */
export const SKILLS_MAX_CHARS = 100_000;
/** What ends a skill cut to SKILL_MAX_CHARS, Claude Code's own marker, verbatim. */
export const SKILL_TRUNCATED = '\n\n[... skill content truncated for compaction; use Read on the skill path if you need the full text]';

/** The sentence under `## Skills not carried`: a listed skill's text is gone, and the Skill tool loads it again. */
export const SKILLS_LISTED_NOTE = 'Their text is not in your context: load one again with the Skill tool before doing work it governs.';

/**
 * The skills a wake carries whole (pinned), as Claude Code carries them after its
 * own compaction: newest loaded first, each cut past SKILL_MAX_CHARS to its head and SKILL_TRUNCATED, and together within
 * SKILLS_MAX_CHARS; one that does not fit what is left is skipped and the next, smaller one may still fit.
 */
export function fitSkills<S extends { text: string }>(skills: readonly S[]): { carried: S[]; skipped: S[] } {
  const carried: S[] = [];
  const skipped: S[] = [];
  let left = SKILLS_MAX_CHARS;
  for (const s of skills) {
    const text = s.text.length > SKILL_MAX_CHARS ? s.text.slice(0, SKILL_MAX_CHARS - SKILL_TRUNCATED.length) + SKILL_TRUNCATED : s.text;
    if (text.length > left) skipped.push(s);
    else (left -= text.length), carried.push({ ...s, text });
  }
  return { carried, skipped };
}

/** Whether a skill's frontmatter pins it: the key set to true (YAML `true`, or the string a quoted value gives). */
export function pinnedBy(frontmatter: unknown): boolean {
  if (frontmatter === null || typeof frontmatter !== 'object') return false;
  const value = (frontmatter as Record<string, unknown>)[FRONTMATTER_KEEP];
  return value === true || (typeof value === 'string' && value.trim().toLowerCase() === 'true');
}

/** Whether a loaded skill is carried whole in every wake: its frontmatter pinned it when it loaded (`keep`, pinnedBy), or `keepSkills` (FORWARD_COMPACTION_KEEP_SKILLS) names it or KEEP_ALL, read at each wake, so a pin set after the skill loaded, a reload's included, holds. */
export function pinned(skill: { skill: string; keep?: true }, keepSkills: readonly string[]): boolean {
  return skill.keep === true || keepSkills.includes(KEEP_ALL) || keepSkills.includes(skill.skill);
}

/**
 * Which loaded skills a wake carries whole and which it lists under `## Skills not carried` (wake.ts), and so which the
 * call's row names (call-row.ts): the pinned ones and those `kept` names (the installing call's keep_skills, keepOutcome)
 * that fit the room (`fitSkills`), in load order together, are carried; every other one is listed, as is a carried one past
 * the room (`skipped`) and every one an unidentified party loaded. `kept` (the split's) names the carried ones only `kept` carries.
 */
export function skillSplit<S extends { skill: string; text: string; keep?: true }, U extends { skill: string }>(skills: readonly S[], unattributed: readonly U[], keepSkills: readonly string[], kept: readonly string[] = []): { carried: S[]; listed: S[]; skipped: S[]; unattributed: U[]; kept: string[] } {
  const whole = (s: S): boolean => pinned(s, keepSkills) || kept.includes(s.skill);
  const fitted = fitSkills(skills.filter(whole));
  return { carried: fitted.carried, listed: skills.filter((s) => !whole(s)), skipped: fitted.skipped, unattributed: [...unattributed], kept: fitted.carried.filter((s) => !pinned(s, keepSkills)).map((s) => s.skill) };
}

/** The skills a split's wake drops (every one it lists as not carried) and carries whole, by name, for the call's row; `kept` the carried ones the call's keep_skills carries. */
export type SkillNames = { drops: string[]; carries: string[]; kept?: string[] };
export const skillsNamed = (split: ReturnType<typeof skillSplit>): SkillNames => ({ drops: [...split.listed, ...split.skipped, ...split.unattributed].map((s) => s.skill), carries: split.carried.map((s) => s.skill), kept: split.kept });

/** One keep_skills name as the call sent it: `at` its place in the array, absent for a name sent as one string (frontier.ts `parseCall`). */
export type KeepName = { name: string; at?: number };
/** `keep_skills` as read: an array's non-blank strings, each with its place, one note per entry that is none; a single string one name; any other value none, with a note. */
export const keepNamesOf = (v: unknown, notes: string[]): KeepName[] => {
  if (typeof v === 'string') return v.trim() === '' ? [] : [{ name: v.trim() }];
  if (!Array.isArray(v)) return (notes.push(`keep_skills must be an array of skill or command names; got ${kind(v)}: none kept.`), []);
  return v.flatMap((name: unknown, at) => (typeof name === 'string' && name.trim() !== '' ? [{ name: name.trim(), at }] : (notes.push(`keep_skills[${at}] must be a non-blank string; got ${kind(name)}: skipped.`), [])));
};
/** What one call's keep_skills did: the loaded names its wake carries whole, those pinned already, and those the party never loaded. */
export type KeepOutcome = { kept: string[]; pinned: string[]; unknown: KeepName[] };

/** Sorts one call's keep_skills against the party's loaded skills (`pinned` by `keepSkills`, FORWARD_COMPACTION_KEEP_SKILLS): kept, pinned already, or never loaded; a repeated name counts once, at its first place. */
export function keepOutcome(loaded: readonly { skill: string; keep?: true }[], asked: readonly KeepName[], keepSkills: readonly string[]): KeepOutcome {
  const outcome: KeepOutcome = { kept: [], pinned: [], unknown: [] }, seen = new Set<string>();
  for (const k of asked) {
    if (seen.has(k.name)) continue;
    seen.add(k.name);
    const skill = loaded.find((s) => s.skill === k.name);
    if (skill === undefined) outcome.unknown.push(k);
    else (pinned(skill, keepSkills) ? outcome.pinned : outcome.kept).push(k.name);
  }
  return outcome;
}

/** The result's lines for a call's keep_skills (keepOutcome), none when it named nothing; `compacts`: whether the call compacts (frontier.ts `receipt`). */
export function keepLines(outcome: KeepOutcome, compacts: boolean): string[] {
  const { kept, pinned: pins, unknown } = outcome;
  return [
    ...(kept.length === 0 ? [] : [compacts ? `keep_skills: the compaction this call feeds carries ${andList(kept)} whole.` : `keep_skills: this call compacts nothing, so nothing is carried for it: ${andList(kept)}.`]),
    ...(pins.length === 0 ? [] : [`keep_skills: ${andList(pins)} ${pins.length === 1 ? 'is' : 'are'} pinned: carried whole in every compaction already.`]),
    ...unknown.map((k) => `keep_skills${k.at === undefined ? '' : `[${k.at}]`} "${k.name}" is no skill or command loaded in your context: skipped.`),
  ];
}

/** A skill's frontmatter `description`, trimmed; undefined when it has none, or one that is no string or blank. */
export function descriptionOf(frontmatter: unknown): string | undefined {
  if (frontmatter === null || typeof frontmatter !== 'object') return undefined;
  const value = (frontmatter as Record<string, unknown>).description;
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : undefined;
}
