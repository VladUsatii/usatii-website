import { NextResponse } from "next/server";
import { pullGoogleCalendarChanges, userIdForGoogleChannel } from "@/lib/google-calendar-sync";

export async function POST(request){const channelId=request.headers.get("x-goog-channel-id")||"",channelToken=request.headers.get("x-goog-channel-token")||"",state=request.headers.get("x-goog-resource-state")||"";const userId=await userIdForGoogleChannel({channelId,channelToken});if(!userId)return NextResponse.json({error:"Invalid channel"},{status:403});if(state!=="sync")await pullGoogleCalendarChanges(userId);return new NextResponse(null,{status:204});}
