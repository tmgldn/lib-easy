import { createInterface } from "node:readline";

export function ask(prompt: string): Promise<string> {
  const readline = createInterface({ input: process.stdin, output: process.stdout });
  const endsWithSpace = prompt === "" || prompt.endsWith(" ") || prompt.endsWith("\n");
  return new Promise((resolve) => {
    readline.question(endsWithSpace ? prompt : `${prompt} `, (answer) => {
      readline.close();
      resolve(answer.trim());
    });
  });
}
