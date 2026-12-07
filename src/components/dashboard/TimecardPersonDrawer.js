"use client";

import { useEffect, useRef } from "react";
import { createPortal } from "react-dom";
import { motion, useReducedMotion } from "framer-motion";
import { X } from "lucide-react";
import css from "./TimecardCalendar.module.css";

export default function TimecardPersonDrawer({ name, onClose, children }) {
  const dialog = useRef(null);
  const closeButton = useRef(null);
  const reduceMotion = useReducedMotion();

  useEffect(() => {
    const element = dialog.current;
    const opener = document.activeElement;
    const overflow = document.body.style.overflow;
    element.showModal();
    closeButton.current.focus();
    document.body.style.overflow = "hidden";
    return () => {
      element.close();
      document.body.style.overflow = overflow;
      if (opener?.isConnected) opener.focus();
    };
  }, []);

  return createPortal(
    <dialog ref={dialog} className={css.drawerDialog} aria-labelledby="timecard-person-name"
      onCancel={event => { event.preventDefault(); onClose(); }}
      onClick={event => { if (event.target === event.currentTarget) onClose(); }}>
      <motion.section className={`${css.root} ${css.drawer}`}
        initial={reduceMotion ? false : { x: "100%" }} animate={{ x: 0 }}
        transition={{ duration: .22, ease: "easeOut" }}>
        <header className={css.drawerHeader}>
          <h2 id="timecard-person-name">{name}</h2>
          <button ref={closeButton} className={css.closeDrawer} type="button" aria-label="Close timecard details" onClick={onClose}><X size={19}/></button>
        </header>
        {children}
      </motion.section>
    </dialog>,
    document.body
  );
}
