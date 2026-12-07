"use client";
import { motion, useReducedMotion } from "framer-motion";

export default function AITransitText({ children }) {
  const reduced = useReducedMotion();
  return <motion.span className={reduced ? "" : "ai-transit-text"} animate={reduced ? undefined : { backgroundPosition: ["100% 0", "-100% 0"] }} transition={reduced ? undefined : { duration: 1.8, repeat: Infinity, ease: "linear" }}>{children}</motion.span>;
}
