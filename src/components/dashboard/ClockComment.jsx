"use client";
import AutomationTooltip from "./AutomationTooltip";

export default function ClockComment({ comment, children }) {
  if (!comment?.trim()) return children;
  return <AutomationTooltip label={comment}>
    <span tabIndex={0} className="cursor-help underline decoration-dotted underline-offset-2">{children}</span>
  </AutomationTooltip>;
}
