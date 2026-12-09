import {
  PromptMentionText,
  usePromptMentionNames,
} from "@/components/task/chat/messages/prompt-mention-components";

/** `host.ui.PromptMentionText`: native prompt-reference parsing and chip rendering. */
export function PluginPromptMentionText({
  text,
  interactive = false,
}: {
  text: string;
  interactive?: boolean;
}) {
  const promptNames = usePromptMentionNames();
  return <PromptMentionText text={text} promptNames={promptNames} focusable={interactive} />;
}
