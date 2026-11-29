import { type Instance, render as inkRender, type RenderOptions } from "ink";
import isInCi from "is-in-ci";
import type { ReactNode } from "react";
import { repaintOnResize } from "./repaint.ts";
import { createStdin } from "./stdin.ts";

/**
 * Ink's `render`, with its stdin wrapped by {@link createStdin} so the mouse works and keys are
 * framed and delivered one at a time. On the alternate screen, the frame is drawn whole again
 * after the terminal resizes ({@link repaintOnResize}). Both are undone once the app unmounts.
 *
 * The repaint follows Ink in deciding whether the session is interactive: `interactive` where
 * given, else a terminal outside CI. Ink keeps off the alternate screen otherwise, writing only the
 * final frame, so erasing the screen there would only litter the output.
 */
export const render = (node: ReactNode, options: RenderOptions = {}): Instance => {
  const stdin = createStdin(options.stdin ?? process.stdin);
  const stdout = (options.stdout ?? process.stdout) as NodeJS.WriteStream;
  const instance = inkRender(node, { ...options, stdin: stdin as unknown as NodeJS.ReadStream });

  let current = node;
  const rerender = instance.rerender;
  instance.rerender = (next) => {
    current = next;
    rerender(next);
  };

  const interactive = options.interactive ?? (!isInCi && Boolean(stdout.isTTY));
  const stopRepainting =
    options.alternateScreen && interactive && stdout.isTTY
      ? repaintOnResize({ instance, stdout, rerender: () => rerender(current) })
      : undefined;

  const destroy = () => {
    stopRepainting?.();
    stdin.destroy();
  };
  instance.waitUntilExit().then(destroy, destroy);
  return instance;
};
