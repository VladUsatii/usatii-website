"use client";

import { useLayoutEffect, useState } from "react";

// Follow the conversation itself, never the surrounding page. Content mutations
// include streamed text; resize covers images, composer growth and keyboards.
export function useChatAutoScroll(enabled = true) {
  const [viewport, setViewport] = useState(null);
  useLayoutEffect(() => {
    if (!viewport || !enabled) return;
    viewport.classList.add("chat-follow-bottom");
    let frame = null;
    const pin = () => {
      frame = null;
      viewport.scrollTo?.({top: Math.max(0, viewport.scrollHeight - viewport.clientHeight), behavior: "instant"});
    };
    const schedule = () => {
      if (frame == null) frame = requestAnimationFrame(pin);
    };
    const resize = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(schedule);
    const observeContent = () => {
      resize?.disconnect();
      resize?.observe(viewport);
      for (const child of viewport.children) resize?.observe(child);
      schedule();
    };
    const mutations = new MutationObserver(observeContent);
    mutations.observe(viewport, {childList:true, subtree:true, characterData:true});
    pin(); observeContent();
    window.visualViewport?.addEventListener("resize", schedule);
    return () => {
      mutations.disconnect(); resize?.disconnect();
      viewport.classList.remove("chat-follow-bottom");
      window.visualViewport?.removeEventListener("resize", schedule);
      if (frame != null) cancelAnimationFrame(frame);
    };
  }, [viewport, enabled]);
  return setViewport;
}
