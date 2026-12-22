import type { MouseEvent } from "react";

/**
 * On a phone a lead chat hides each message's action row until the message
 * is tapped. A tap marks the message that holds the tapped point (the
 * nearest ancestor holding an action row) and clears the mark elsewhere;
 * CSS in globals.css shows the marked message's row.
 */
export function markTappedLeadMessage(event: MouseEvent<HTMLElement>) {
  const panel = event.currentTarget;
  let element = event.target instanceof HTMLElement ? event.target : null;
  while (element && element !== panel && !element.querySelector("[data-message-actions]")) {
    element = element.parentElement;
  }
  const message = element && element !== panel ? element : null;
  for (const marked of panel.querySelectorAll("[data-message-tapped]")) {
    if (marked !== message) marked.removeAttribute("data-message-tapped");
  }
  message?.setAttribute("data-message-tapped", "");
}
