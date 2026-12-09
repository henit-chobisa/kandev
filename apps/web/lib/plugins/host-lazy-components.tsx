import { ChunkLoading } from "@/components/chunk-loading";
import dynamic from "@/lib/routing/client-dynamic";

// The editor, markdown and chat graphs behind these host components load only
// when a plugin renders one, not at plugin boot.

export const RichTextEditor = dynamic(
  () => import("@/components/editors/tiptap/rich-text-editor").then((m) => m.RichTextEditor),
  { loading: () => <ChunkLoading /> },
);

export const RichTextReadOnly = dynamic(
  () => import("@/components/editors/tiptap/rich-text-editor").then((m) => m.RichTextReadOnly),
  { loading: () => <ChunkLoading compact /> },
);

export const TaskCreateDialog = dynamic(() =>
  import("@/components/task-create-dialog").then((m) => m.TaskCreateDialog),
);

export const WorkspaceAgentChat = dynamic(
  () => import("@/components/plugins/workspace-agent-chat").then((m) => m.WorkspaceAgentChat),
  { loading: () => <ChunkLoading /> },
);

const LazyPromptMentionText = dynamic(
  () => import("./plugin-prompt-mention-text").then((m) => m.PluginPromptMentionText),
  { loading: () => null },
);

// The host API types this slot as a function component.
export function PromptMentionText(props: { text: string; interactive?: boolean }) {
  return <LazyPromptMentionText {...props} />;
}
