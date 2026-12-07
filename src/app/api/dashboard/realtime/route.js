import {NextResponse} from 'next/server';
import {getActiveStaffSession} from '@/lib/staff-session';
import {staffLiveTicket,parseLiveRooms} from '@/lib/realtime/authorization';
export async function GET(request){try{const session=await getActiveStaffSession();if(!session)return NextResponse.json({error:'Unauthorized.'},{status:401});return NextResponse.json(await staffLiveTicket(session.user,parseLiveRooms(request)),{headers:{'Cache-Control':'private, no-store'}});}catch(error){return NextResponse.json({error:error.status?error.message:'Live subscription unavailable.'},{status:error.status||503});}}
