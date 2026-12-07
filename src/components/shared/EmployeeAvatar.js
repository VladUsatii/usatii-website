"use client";

import Image from "next/image";
import { employeeInitials } from "@/lib/employee-identity";

export function EmployeeAvatar({ person, size = "md", className = "" }) {
  const sizes = { sm: "h-8 w-8 text-[10px]", md: "h-10 w-10 text-xs", lg: "h-16 w-16 text-lg", xl: "h-20 w-20 text-xl" };
  return <span className={`relative inline-grid shrink-0 place-items-center overflow-hidden rounded-full bg-slate-200 font-bold text-slate-700 ${sizes[size] || sizes.md} ${className}`}>
    {employeeInitials(person?.name, person?.email)}
    {person?.profilePhotoUrl ? <Image src={person.profilePhotoUrl} alt="" fill sizes="80px" unoptimized className="object-cover" onError={(event)=>{event.currentTarget.hidden=true;}} /> : null}
  </span>;
}
