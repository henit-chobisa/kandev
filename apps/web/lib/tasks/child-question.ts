export type ChildQuestionOption = {
  label: string;
  description?: string;
};

export type ChildQuestionItem = {
  title: string;
  prompt: string;
  options: ChildQuestionOption[];
};

export type ChildQuestion = {
  childTitle: string;
  context: string;
  questions: ChildQuestionItem[];
};

const HEADER = "AUTOPILOT CHILD QUESTION";
const NO_CONTEXT = "(no additional context)";
const CHILD_RE = /^Child task: (.*) \(([^()\s]+)\)$/m;

function str(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function parseOptions(raw: unknown): ChildQuestionOption[] {
  if (!Array.isArray(raw)) return [];
  const options: ChildQuestionOption[] = [];
  for (const entry of raw) {
    const label = str((entry as { label?: unknown } | null)?.label);
    if (!label) continue;
    const description = str((entry as { description?: unknown }).description);
    options.push(description ? { label, description } : { label });
  }
  return options;
}

function parseQuestions(json: string): ChildQuestionItem[] | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(json);
  } catch {
    return null;
  }
  if (!Array.isArray(parsed) || parsed.length === 0) return null;
  const items: ChildQuestionItem[] = [];
  for (const entry of parsed) {
    const q = entry as { title?: unknown; prompt?: unknown; options?: unknown } | null;
    const prompt = str(q?.prompt);
    if (!prompt) return null;
    items.push({ title: str(q?.title), prompt, options: parseOptions(q?.options) });
  }
  return items;
}

/**
 * Reads the parent's wake-up text for a child question
 * (`formatParentQuestionPrompt` in the backend). Returns null for anything that
 * does not parse, so the caller shows the text unchanged.
 */
export function parseChildQuestion(content: string): ChildQuestion | null {
  if (!content.startsWith(HEADER)) return null;
  const child = CHILD_RE.exec(content);
  const qStart = content.indexOf("\n\nQuestions:\n");
  const replyAt = content.lastIndexOf("\n\nReply to this child");
  if (!child || qStart < 0 || replyAt < qStart) return null;
  const questions = parseQuestions(content.slice(qStart + "\n\nQuestions:\n".length, replyAt));
  if (!questions) return null;
  const ctxMatch = /\nContext: ([\s\S]*)$/.exec(content.slice(0, qStart));
  const context = str(ctxMatch?.[1]);
  return {
    childTitle: child[1].trim(),
    context: context === NO_CONTEXT ? "" : context,
    questions,
  };
}
