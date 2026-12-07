"use client";
import { useState } from 'react';
import Image from 'next/image';
import styles from './Docs.module.css';
export function GuideAvatar({ employee, className = '' }) {
  const [failed, setFailed] = useState(false);
  const initials = (employee.name || 'Employee').trim().split(/\s+/).slice(0, 2).map(part => part[0]).join('').toUpperCase();
  return <span className={`${styles.avatar} ${className}`} aria-label={employee.name}>
    {employee.photoUrl && !failed ? <Image src={employee.photoUrl} alt="" width={32} height={32} unoptimized onError={() => setFailed(true)}/> : initials}
  </span>;
}
