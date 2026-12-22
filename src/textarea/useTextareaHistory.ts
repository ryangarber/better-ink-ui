import { useRef, useState } from "react";

/** Which entries a step through the history stops on. */
export type TextareaHistoryFilter<T> = (entry: T) => boolean;

export interface TextareaHistory<T> {
  /**
   * The entry before the one shown, or before `current` when nothing is recalled yet. `current`
   * is kept: the first step back puts it by as the draft, and later steps put it by as an edit to
   * the entry it was recalled from. Undefined, with nothing kept, when there is no older entry.
   */
  back: (current: T, filter?: TextareaHistoryFilter<T>) => T | undefined;
  /**
   * The entry after the one shown, or the draft once past the newest, which ends the recall.
   * Undefined when nothing is recalled.
   */
  forward: (current: T, filter?: TextareaHistoryFilter<T>) => T | undefined;
  /** Ends the recall, dropping the draft and every edit. */
  reset: () => void;
  /** Whether an entry is recalled, rather than the draft. */
  isRecalling: boolean;
}

/**
 * Steps through states the consumer stored, oldest first — the messages sent, the commands run —
 * the way a shell steps through its history: the state being written is put by as the draft on
 * the first step back and given back on stepping forward past the newest, and an entry edited
 * after it was recalled keeps the edit until the recall ends. A change to `entries` (a new one
 * stored) ends it.
 *
 * What a state is is the consumer's: the value alone, the value with the cursor, or a document
 * with what its atoms stand for. The history only hands states back; putting one in the text area
 * is the consumer's too.
 *
 * ```tsx
 * const history = useTextareaHistory({ entries: sent });
 * <Textarea
 *   onKey={(input, key) => {
 *     if (!key.ctrl || !(key.upArrow || key.downArrow)) return;
 *     const state = key.upArrow ? history.back(value) : history.forward(value);
 *     if (state !== undefined) setValue(state);
 *     return true;
 *   }}
 * />
 * ```
 */
export const useTextareaHistory = <T>({
  entries
}: {
  entries: readonly T[];
}): TextareaHistory<T> => {
  const stateRef = useRef({
    entries,
    /** The entry recalled, or null for the draft. */
    index: null as number | null,
    draft: undefined as T | undefined,
    edits: new Map<number, T>()
  });
  const [isRecalling, setIsRecalling] = useState(false);

  /** The state as it stands for `entries`, started over when they changed. */
  const current = () => {
    const state = stateRef.current;
    if (state.entries !== entries) {
      state.entries = entries;
      state.index = null;
      state.draft = undefined;
      state.edits.clear();
    }
    return state;
  };

  const reset = () => {
    const state = current();
    state.index = null;
    state.draft = undefined;
    state.edits.clear();
    setIsRecalling(false);
  };

  const step = (shown: T, direction: -1 | 1, filter?: TextareaHistoryFilter<T>) => {
    const state = current();
    const from = state.index ?? entries.length;
    if (state.index === null && direction === 1) return undefined;

    let to = from + direction;
    while (to >= 0 && to < entries.length && filter && !filter(entries[to] as T)) to += direction;
    if (to < 0) return undefined;

    if (state.index === null) state.draft = shown;
    else state.edits.set(state.index, shown);

    // Past the newest: back to the draft.
    if (to >= entries.length) {
      const draft = state.draft;
      state.index = null;
      state.draft = undefined;
      setIsRecalling(false);
      return draft;
    }

    state.index = to;
    setIsRecalling(true);
    return state.edits.get(to) ?? (entries[to] as T);
  };

  return {
    back: (shown, filter) => step(shown, -1, filter),
    forward: (shown, filter) => step(shown, 1, filter),
    reset,
    isRecalling
  };
};

/**
 * `entries` with `entry` stored as the newest, and the oldest let go past `max` — or `entries`
 * themselves, untouched, when `entry` is the newest already.
 */
export const pushHistory = <T>(
  entries: readonly T[],
  entry: T,
  { max = 100, isEqual = Object.is }: { max?: number; isEqual?: (a: T, b: T) => boolean } = {}
): readonly T[] => {
  const last = entries.at(-1);
  if (last !== undefined && isEqual(last, entry)) return entries;
  return [...entries, entry].slice(-max);
};
