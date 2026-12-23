"use client";

import { useState } from "react";
import { IconChevronRight } from "@tabler/icons-react";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@kandev/ui/collapsible";
import { cn } from "@/lib/utils";
import { t } from "@/lib/i18n";
import type { ChildQuestion, ChildQuestionItem } from "@/lib/tasks/child-question";

function QuestionBlock({ item }: { item: ChildQuestionItem }) {
  return (
    <div className="space-y-1" data-testid="child-question-item">
      {item.title && <div className="text-xs font-medium text-foreground">{item.title}</div>}
      <p className="whitespace-pre-wrap break-words text-[13px] leading-relaxed">{item.prompt}</p>
      {item.options.length > 0 && (
        <ul className="list-disc space-y-0.5 pl-5 text-[13px]" data-testid="child-question-options">
          {item.options.map((option) => (
            <li key={option.label}>
              <span>{option.label}</span>
              {option.description && (
                <span className="text-muted-foreground">: {option.description}</span>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function ContextToggle({ context }: { context: string }) {
  const [open, setOpen] = useState(false);
  return (
    <Collapsible open={open} onOpenChange={setOpen}>
      <CollapsibleTrigger
        className="flex cursor-pointer items-center gap-1 text-xs text-muted-foreground hover:text-foreground"
        data-testid="child-question-context-toggle"
      >
        <IconChevronRight className={cn("h-3.5 w-3.5 transition-transform", open && "rotate-90")} />
        <span>{t("chat:childQuestionContext")}</span>
      </CollapsibleTrigger>
      <CollapsibleContent className="pt-1">
        <p className="whitespace-pre-wrap break-words text-xs text-muted-foreground">{context}</p>
      </CollapsibleContent>
    </Collapsible>
  );
}

/** Compact chat card for a child card's question to its parent. */
export function ChildQuestionCard({ question }: { question: ChildQuestion }) {
  return (
    <div className="space-y-2" data-testid="child-question-card">
      <div className="text-xs text-muted-foreground">
        {t("chat:childQuestionAsks", { title: question.childTitle })}
      </div>
      {question.questions.map((item, index) => (
        <QuestionBlock key={index} item={item} />
      ))}
      {question.context && <ContextToggle context={question.context} />}
    </div>
  );
}
