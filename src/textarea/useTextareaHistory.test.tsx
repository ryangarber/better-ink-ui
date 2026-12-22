import { useState } from "react";
import { render } from "../testing/index.tsx";
import { Textarea } from "./Textarea.tsx";
import { pushHistory, useTextareaHistory } from "./useTextareaHistory.ts";

const KEY = {
  ctrlUp: "\x1b[1;5A",
  ctrlDown: "\x1b[1;5B",
  enter: "\r"
};

/** A field that stores what it sends, and steps back through it with Ctrl+↑/↓. */
function Field({ state }: { state: { value: string; entries: readonly string[] } }) {
  const [value, setValue] = useState("");
  const [entries, setEntries] = useState<readonly string[]>([]);
  const history = useTextareaHistory({ entries });
  state.value = value;
  state.entries = entries;

  // Commands, written after a `!`, are stepped through apart from messages.
  const isCommand = (text: string) => text.startsWith("!");

  return (
    <Textarea
      focus
      value={value}
      onChange={setValue}
      onEnter={() => {
        setEntries((entries) => pushHistory(entries, value));
        setValue("");
      }}
      onKey={(_input, key) => {
        if (!key.ctrl || !(key.upArrow || key.downArrow)) return;
        const filter = (entry: string) => isCommand(entry) === isCommand(value);
        const state = key.upArrow ? history.back(value, filter) : history.forward(value, filter);
        if (state !== undefined) setValue(state);
        return true;
      }}
    />
  );
}

async function field() {
  const state = { value: "", entries: [] as readonly string[] };
  const screen = render(<Field state={state} />);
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

describe("useTextareaHistory", () => {
  it("steps back and forward, giving the draft back past the newest", async () => {
    const screen = await field();
    await screen.press("one", KEY.enter, "two", KEY.enter, "dra", "ft");

    await screen.press(KEY.ctrlUp);
    expect(screen.state.value).toBe("two");
    await screen.press(KEY.ctrlUp);
    expect(screen.state.value).toBe("one");
    // Nothing older: it stays.
    await screen.press(KEY.ctrlUp);
    expect(screen.state.value).toBe("one");

    await screen.press(KEY.ctrlDown, KEY.ctrlDown);
    expect(screen.state.value).toBe("draft");
    // Nothing newer than the draft.
    await screen.press(KEY.ctrlDown);
    expect(screen.state.value).toBe("draft");
    screen.done();
  });

  it("keeps an edit to a recalled entry until the recall ends", async () => {
    const screen = await field();
    await screen.press("one", KEY.enter, "two", KEY.enter);

    await screen.press(KEY.ctrlUp, "!", KEY.ctrlUp, KEY.ctrlDown);
    expect(screen.state.value).toBe("two!");
    expect(screen.state.entries).toEqual(["one", "two"]);

    // Sending ends the recall: the edit goes out, and the entry is as it was.
    await screen.press(KEY.enter, KEY.ctrlUp, KEY.ctrlUp);
    expect(screen.state.entries).toEqual(["one", "two", "two!"]);
    expect(screen.state.value).toBe("two");
    screen.done();
  });

  it("steps only through the entries the filter lets through", async () => {
    const screen = await field();
    await screen.press("hi", KEY.enter, "!ls", KEY.enter, "bye", KEY.enter, "!");

    await screen.press(KEY.ctrlUp);
    expect(screen.state.value).toBe("!ls");
    await screen.press(KEY.ctrlUp);
    expect(screen.state.value).toBe("!ls");
    await screen.press(KEY.ctrlDown);
    expect(screen.state.value).toBe("!");
    screen.done();
  });
});

describe("pushHistory", () => {
  it("stores an entry as the newest, letting the oldest go past the most kept", () => {
    expect(pushHistory(["a", "b"], "c", { max: 2 })).toEqual(["b", "c"]);
  });

  it("leaves the entries as they are for the newest again", () => {
    const entries = ["a", "b"];
    expect(pushHistory(entries, "b")).toBe(entries);
  });
});
