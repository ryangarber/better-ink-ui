import type { Key } from "ink";
import { useEffect, useRef, useState } from "react";
import type {
  TextareaCompleter,
  TextareaCompletionContext,
  TextareaCompletionMenu,
  TextareaCompletions,
  TextareaEdit
} from "./types.ts";

type Answer = TextareaCompletions | null | undefined;

/** The longest start every one of `values` shares. */
const commonPrefix = (values: readonly string[]) => {
  const [first = "", ...rest] = values;
  let length = first.length;
  for (const value of rest) {
    let index = 0;
    while (index < length && value[index] === first[index]) index += 1;
    length = index;
  }
  return first.slice(0, length);
};

const isPromise = (answer: unknown): answer is Promise<Answer> =>
  typeof (answer as Promise<Answer> | undefined)?.then === "function";

export interface TextareaCompletionOptions {
  value: string;
  /** The cursor, as an offset into `value`. */
  offset: number;
  /** Works out the completions at the cursor. Without one, completion is off. */
  complete?: TextareaCompleter;
  /**
   * Makes a completion's edit, which may come after the key that asked for it. A text area's
   * `handle` makes it like any other, undone and redone with the rest.
   */
  onEdit: (edit: TextareaEdit) => void;
  /** Whether a list that is open is narrowed as the text under it is written. @default true */
  isLive?: boolean;
}

export interface TextareaCompletion {
  /** The completions listed, while there is more than one to take. */
  menu: TextareaCompletionMenu | null;
  /** Whether a completer is still working on its answer. */
  isPending: boolean;
  /**
   * For a text area's `onKey`: Tab completes, and while a list is open steps through it (back
   * under Shift), writing each in as it goes. Enter takes the one stepped onto, and Escape closes
   * the list. True when it took the key.
   */
  handleKey: (input: string, key: Key) => boolean;
  /** Completes at the cursor, as Tab does. */
  complete: () => void;
  /** Steps onto a completion in the list, writing it in. */
  select: (index: number) => void;
  /**
   * Takes a completion in the list, or the one stepped onto (else the first), writing it in with
   * its suffix and closing the list — or, for a partial one, listing what follows it.
   */
  accept: (index?: number) => boolean;
  /** Closes the list, leaving the text as it is. */
  dismiss: () => void;
}

/**
 * Tab completion for a text area, as a shell has it: Tab writes in the one completion there is,
 * or as much as every completion shares and lists them all, to be stepped through with Tab or
 * taken from the list. A list stays open while the text under it is written, narrowed as it goes,
 * and closes once the cursor leaves the word.
 *
 * The completer may answer at once or in time; an answer that comes after the value has moved on
 * is dropped. The list is the consumer's to draw, from `menu`.
 *
 * ```tsx
 * const handle = useRef<TextareaHandle>(null);
 * const completion = useTextareaCompletion({
 *   value,
 *   offset,
 *   complete: ({ value, offset }) => ({ start, end: offset, items }),
 *   onEdit: (edit) => handle.current?.edit(edit)
 * });
 * <Textarea handle={handle} onKey={completion.handleKey} … />
 * ```
 */
export const useTextareaCompletion = ({
  value,
  offset,
  complete,
  onEdit,
  isLive = true
}: TextareaCompletionOptions): TextareaCompletion => {
  const [menu, setMenuState] = useState<TextareaCompletionMenu | null>(null);
  const [isPending, setIsPending] = useState(false);

  // Read by keys that may come before the next render.
  const menuRef = useRef(menu);
  const setMenu = (next: TextareaCompletionMenu | null) => {
    menuRef.current = next;
    setMenuState(next);
  };

  const completeRef = useRef(complete);
  completeRef.current = complete;
  const onEditRef = useRef(onEdit);
  onEditRef.current = onEdit;

  // The value and cursor as last known: as rendered, or as the last completion left them, which
  // the render after it catches up to.
  const knownRef = useRef({ value, offset });
  const requestRef = useRef<AbortController | null>(null);

  const cancel = () => {
    requestRef.current?.abort();
    requestRef.current = null;
    setIsPending(false);
  };

  /** Writes text over a range, and gives back where it leaves the cursor. */
  const write = (start: number, end: number, text: string) => {
    const { value } = knownRef.current;
    const next = value.slice(0, start) + text + value.slice(end);
    const at = start + text.length;
    knownRef.current = { value: next, offset: at };
    if (next !== value) onEditRef.current({ value: next, selection: [at, at] });
    return at;
  };

  const settle = (answer: Answer, reason: TextareaCompletionContext["reason"]) => {
    const items = answer?.items ?? [];
    if (!answer || !items.length) {
      setMenu(null);
      return;
    }

    // Only the list of the word it was open on is narrowed; a word of its own closes it.
    if (reason === "refine") {
      const open = menuRef.current;
      if (open && answer.start !== open.start) setMenu(null);
      else setMenu({ ...answer, selected: null });
      return;
    }

    const [only] = items;
    if (only && items.length === 1) {
      write(answer.start, answer.end, only.value + (only.suffix ?? ""));
      setMenu(null);
      return;
    }

    const typed = knownRef.current.value.slice(answer.start, answer.end);
    const shared = commonPrefix(items.map((item) => item.value));
    const end = shared.length > typed.length ? write(answer.start, answer.end, shared) : answer.end;
    setMenu({ ...answer, end, selected: null });
  };

  const request = (reason: TextareaCompletionContext["reason"]) => {
    const completer = completeRef.current;
    if (!completer) return;

    requestRef.current?.abort();
    const controller = new AbortController();
    requestRef.current = controller;

    const { value, offset } = knownRef.current;
    let answer: ReturnType<TextareaCompleter>;
    try {
      answer = completer({ value, offset, signal: controller.signal, reason });
    } catch {
      requestRef.current = null;
      return;
    }

    if (!isPromise(answer)) {
      requestRef.current = null;
      settle(answer, reason);
      return;
    }

    setIsPending(true);
    const isCurrent = () =>
      requestRef.current === controller &&
      knownRef.current.value === value &&
      knownRef.current.offset === offset;
    answer.then(
      (result) => {
        if (!isCurrent()) return;
        requestRef.current = null;
        setIsPending(false);
        settle(result, reason);
      },
      () => {
        if (requestRef.current !== controller) return;
        requestRef.current = null;
        setIsPending(false);
      }
    );
  };

  // A change that was not a completion's: whatever was being worked out is stale, and a list
  // open is narrowed to what is now written, or closed.
  // biome-ignore lint/correctness/useExhaustiveDependencies: run on a change of the value or cursor alone
  useEffect(() => {
    const known = knownRef.current;
    if (known.value === value && known.offset === offset) return;
    knownRef.current = { value, offset };
    cancel();
    if (!menuRef.current) return;
    if (isLive && completeRef.current) request("refine");
    else setMenu(null);
  }, [value, offset]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: closed once completion is turned off
  useEffect(() => {
    if (complete) return;
    cancel();
    if (menuRef.current) setMenu(null);
  }, [!complete]);

  useEffect(() => () => requestRef.current?.abort(), []);

  const select = (index: number) => {
    const open = menuRef.current;
    const item = open?.items[index];
    if (!open || !item) return;
    const end = write(open.start, open.end, item.value);
    setMenu({ ...open, end, selected: index });
  };

  const accept = (index?: number) => {
    const open = menuRef.current;
    const item = open?.items[index ?? open.selected ?? 0];
    if (!open || !item) return false;
    cancel();
    write(open.start, open.end, item.value + (item.suffix ?? ""));
    setMenu(null);
    if (item.isPartial) request("refine");
    return true;
  };

  const dismiss = () => {
    cancel();
    setMenu(null);
  };

  const handleKey = (_input: string, key: Key) => {
    if (!completeRef.current) return false;

    const open = menuRef.current;
    if (open) {
      if (key.tab) {
        const count = open.items.length;
        const step = key.shift ? -1 : 1;
        const from = open.selected ?? (key.shift ? 0 : -1);
        select((from + step + count) % count);
        return true;
      }
      if (key.escape) {
        dismiss();
        return true;
      }
      if (key.return && !key.shift && !key.ctrl && !key.meta && open.selected !== null) {
        accept();
        return true;
      }
      return false;
    }

    if (key.tab && !key.shift) {
      request("complete");
      return true;
    }
    return false;
  };

  return {
    menu,
    isPending,
    handleKey,
    complete: () => request("complete"),
    select,
    accept,
    dismiss
  };
};
