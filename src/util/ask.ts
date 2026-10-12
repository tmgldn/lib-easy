let pendingInput = "";

/**
 * Ask the user a question on stdin, resolving with the next line of input.
 *
 * Implemented directly on the stdin stream (rather than one readline
 * interface per question) so that a single shared buffer carries over
 * between consecutive questions - readline discards buffered input when
 * its interface is closed, which loses piped-in answers.
 */
export function ask(prompt: string): Promise<string> {
  const endsWithSpace = prompt === "" || prompt.endsWith(" ") || prompt.endsWith("\n");
  process.stdout.write(endsWithSpace ? prompt : `${prompt} `);
  return new Promise((resolve) => {
    const finish = (answer: string): void => {
      process.stdin.off("data", onData);
      process.stdin.off("end", onEnd);
      process.stdin.pause();
      resolve(answer.trim());
    };
    const onData = (chunk: Buffer): void => {
      pendingInput += chunk.toString("utf8");
      const newlineIndex = pendingInput.indexOf("\n");
      if (newlineIndex >= 0) {
        const answer = pendingInput.slice(0, newlineIndex);
        pendingInput = pendingInput.slice(newlineIndex + 1);
        finish(answer);
      }
    };
    const onEnd = (): void => {
      finish(pendingInput);
      pendingInput = "";
    };
    const newlineIndex = pendingInput.indexOf("\n");
    if (newlineIndex >= 0) {
      const answer = pendingInput.slice(0, newlineIndex);
      pendingInput = pendingInput.slice(newlineIndex + 1);
      finish(answer);
      return;
    }
    process.stdin.on("data", onData);
    process.stdin.on("end", onEnd);
    process.stdin.resume();
  });
}
