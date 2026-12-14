import { NextResponse } from "next/server";
import { getActiveStaffSession } from "@/lib/staff-session";
export async function customerActor() {return (await getActiveStaffSession())?.user || null;}
export function customerError(error){
  if (error?.code === "PDF_STORAGE") {
    console.error("Customer PDF storage failed", error.cause?.code);
    return NextResponse.json({ error: error.message }, { status: 503 });
  }
  const status=error?.code==="VALIDATION"?400:error?.code==="FORBIDDEN"?403:error?.code==="CONFLICT"?409:error?.code==="NOT_FOUND"?404:500;if(status===500)console.error("Customer API error",error);return NextResponse.json({error:status===500?"Unable to complete the customer request.":error.message},{status});}
