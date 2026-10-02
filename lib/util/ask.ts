import { createInterface } from "node:readline";

import { processStreams, type Streams } from "./streams.ts";

/**
 * Asks the user a question on the given stdin and resolves with the trimmed
 * answer; the prompt is written to the given stdout.
 */
export function ask(prompt: string, streams: Streams = processStreams): Promise<string> {
  const readline = createInterface({ input: streams.stdin, output: streams.stdout });
  const endsWithSpace = prompt === "" || prompt.endsWith(" ") || prompt.endsWith("\n");
  return new Promise((resolve) => {
    readline.question(endsWithSpace ? prompt : `${prompt} `, (answer) => {
      readline.close();
      resolve(answer.trim());
    });
  });
}
