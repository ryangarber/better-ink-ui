import { Text } from "ink";
import { useRef, useState } from "react";
import { render } from "../testing/index.tsx";
import { Textarea } from "./Textarea.tsx";
import { TextareaUtils } from "./TextareaUtils.ts";
import type {
  TextareaCompleter,
  TextareaCompletionItem,
  TextareaCursor,
  TextareaHandle
} from "./types.ts";
import { useTextareaCompletion } from "./useTextareaCompletion.ts";

const KEY = {
  tab: "\t",
  shiftTab: "\x1b[Z",
  enter: "\r",
  /** Escape over the kitty protocol, which nothing waits on to tell from the start of a sequence. */
  escape: "\x1b[27u",
  backspace: "\x7f",
  ctrlZ: "\x1a"
};

const FILES = ["alpha.txt", "alpine/", "beta.txt"];

/** Completes the word before the cursor from `FILES`, a directory going on from its slash. */
const files: TextareaCompleter = ({ value, offset }) => {
  const start = value.lastIndexOf(" ", offset - 1) + 1;
  const word = value.slice(start, offset);
  const items: TextareaCompletionItem[] = FILES.filter((file) => file.startsWith(word)).map(
    (file) => ({
      value: file,
      suffix: file.endsWith("/") ? "" : " ",
      isPartial: file.endsWith("/")
    })
  );
  return { start, end: offset, items };
};

function Field({
  initial,
  complete,
  state
}: {
  initial: string;
  complete: TextareaCompleter;
  state: { value: string; menu: string[] | null; selected: number | null };
}) {
  const [value, setValue] = useState(initial);
  const [cursor, setCursor] = useState<TextareaCursor>(
    TextareaUtils.cursor(initial, initial.length)
  );
  const handle = useRef<TextareaHandle>(null);
  const completion = useTextareaCompletion({
    value,
    offset: TextareaUtils.offset(value, cursor),
    complete,
    onEdit: (edit) => handle.current?.edit(edit)
  });
  state.value = value;
  state.menu = completion.menu?.items.map((item) => item.value) ?? null;
  state.selected = completion.menu?.selected ?? null;
  return (
    <>
      <Textarea
        focus
        handle={handle}
        value={value}
        onChange={setValue}
        cursor={cursor}
        onCursorChange={setCursor}
        onKey={completion.handleKey}
      />
      <Text>{completion.isPending ? "pending" : "idle"}</Text>
    </>
  );
}

/** Lets an answer that came in time be rendered. */
const settled = () => new Promise((resolve) => setTimeout(resolve, 50));

async function field(initial: string, complete: TextareaCompleter = files) {
  const state = { value: initial, menu: null as string[] | null, selected: null as number | null };
  const screen = render(<Field initial={initial} complete={complete} state={state} />);
  await screen.idle();
  return {
    state,
    press: async (...keys: string[]) => {
      for (const key of keys) {
        screen.stdin.write(key);
        await screen.idle();
      }
    },
    done: () => {
      screen.unmount();
      screen.cleanup();
    }
  };
}

describe("useTextareaCompletion", () => {
  it("writes in the one completion there is, with its suffix", async () => {
    const screen = await field("cat b");
    await screen.press(KEY.tab);
    expect(screen.state.value).toBe("cat beta.txt ");
    expect(screen.state.menu).toBeNull();
    screen.done();
  });

  it("writes what the completions share and lists them", async () => {
    const screen = await field("cat a");
    await screen.press(KEY.tab);
    expect(screen.state.value).toBe("cat alp");
    expect(screen.state.menu).toEqual(["alpha.txt", "alpine/"]);
    screen.done();
  });

  it("steps through the list with Tab and Shift+Tab, and takes one with Enter", async () => {
    const screen = await field("cat a");
    await screen.press(KEY.tab, KEY.tab);
    expect(screen.state.value).toBe("cat alpha.txt");
    await screen.press(KEY.tab);
    expect(screen.state.value).toBe("cat alpine/");
    await screen.press(KEY.shiftTab);
    expect(screen.state.value).toBe("cat alpha.txt");
    await screen.press(KEY.enter);
    expect(screen.state.value).toBe("cat alpha.txt ");
    expect(screen.state.menu).toBeNull();
    screen.done();
  });

  it("narrows the list as the word is written, and closes it past the word", async () => {
    const screen = await field("cat a");
    await screen.press(KEY.tab);
    expect(screen.state.menu).toHaveLength(2);
    await screen.press("i");
    expect(screen.state.value).toBe("cat alpi");
    expect(screen.state.menu).toEqual(["alpine/"]);
    await screen.press(" ");
    expect(screen.state.menu).toBeNull();
    screen.done();
  });

  it("closes the list on Escape, leaving the text", async () => {
    const screen = await field("cat a");
    await screen.press(KEY.tab, KEY.escape);
    expect(screen.state.menu).toBeNull();
    expect(screen.state.value).toBe("cat alp");
    screen.done();
  });

  it("waits on a completer that answers in time, and drops an answer come too late", async () => {
    let resolve: () => void = () => {};
    const slow: TextareaCompleter = (context) =>
      new Promise((done) => {
        resolve = () => done(files(context) as ReturnType<typeof files> & object);
      });

    const screen = await field("cat b", slow);
    await screen.press(KEY.tab);
    resolve();
    await settled();
    expect(screen.state.value).toBe("cat beta.txt ");

    await screen.press("cat b", KEY.tab, "x");
    resolve();
    await settled();
    expect(screen.state.value).toBe("cat beta.txt cat bx");
    screen.done();
  });

  it("undoes a completion like any other edit", async () => {
    const screen = await field("cat b");
    await screen.press(KEY.tab, KEY.ctrlZ);
    expect(screen.state.value).toBe("cat b");
    screen.done();
  });
});
