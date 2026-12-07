"use client";
import DateTimeSelector from "@/components/ui/DateTimeSelector";
export default function WorkDateField({label,value,onChange}) {return <DateTimeSelector type="date" aria-label={label} value={value} onChange={event=>onChange(event.target.value)}/>;}
