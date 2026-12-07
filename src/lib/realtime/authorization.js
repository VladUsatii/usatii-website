import 'server-only';
import {mintLiveTicket} from './server';
import {getDashboardAcl} from '@/lib/dashboard-acl-store';
import {listInboxes,canUserAccessCommunicationThread,getThreadById,getInboxById} from '@/lib/communications/store';
import {canAccessCommunicationsInbox} from '@/lib/communications/permissions';
import {getAiConversationForUser} from '@/lib/ai/store';
import {findStaffUserById} from '@/lib/staff-users';

export async function staffLiveTicket(user,requestedRooms=[]){
 const staff=await findStaffUserById(user.id);
 if(!staff||staff.status!=='active')throw Object.assign(Error('Unauthorized.'),{status:401});
 const acl=await getDashboardAcl(staff.id),channels=['p:'+staff.id];
 if(acl.pages?.accounting?.view)channels.push('g:accounting');

 if(acl.pages?.['live-chat']?.view)channels.push('g:livechat');
 if(acl.pages?.communications?.view){for(const inbox of await listInboxes())if(canAccessCommunicationsInbox({user:staff,inbox}))channels.push('g:communications:'+inbox.id);}
 if(!Array.isArray(requestedRooms)||requestedRooms.length>8)throw Object.assign(Error('Too many live scopes.'),{status:400});
 for(const room of requestedRooms){
  const id=String(room?.id||'');if(!/^[A-Za-z0-9_-]{1,120}$/.test(id))throw Object.assign(Error('Invalid live scope.'),{status:400});
  if(room.feature==='ai'){
   if(!acl.pages?.ai?.view)throw Object.assign(Error('AI access required.'),{status:403});
   const conversation=await getAiConversationForUser({user:staff,conversationId:id});
   if(!conversation||!['owner','read','read_write'].includes(conversation.access))throw Object.assign(Error('Conversation access required.'),{status:403});
   channels.push('c:ai:'+id);
  }else if(room.feature==='communications'){
   if(!acl.pages?.communications?.view)throw Object.assign(Error('Communications access required.'),{status:403});
   const thread=await getThreadById(id),inbox=thread?.inboxId?await getInboxById(thread.inboxId):null;
   if(!canAccessCommunicationsInbox({user:staff,inbox})||!await canUserAccessCommunicationThread({threadId:id,userId:staff.id}))throw Object.assign(Error('Conversation access required.'),{status:403});
   channels.push('c:communications:'+id);
  }else if(room.feature==='permits'){
   if(id!=='permits'||!acl.pages?.permits?.view)throw Object.assign(Error('Permits access required.'),{status:403});
   channels.push('g:permits');
  }else if(room.feature!=='livechat'&&room.feature!=='installer')throw Object.assign(Error('Unknown live scope.'),{status:400});
 }
 return mintLiveTicket('p:'+staff.id,channels);
}
export function parseLiveRooms(request){
 const raw=new URL(request.url).searchParams.get('rooms')||'[]';if(raw.length>4000)throw Object.assign(Error('Invalid scopes.'),{status:400});return JSON.parse(raw);
}
