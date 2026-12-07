// Adapt the existing job room to the Calls text-conversation UI; no SMS is sent.
export const installerThreadId = id => `installer:${id}`;
export const installerDispatchId = id => String(id || '').startsWith('installer:') ? String(id).slice(10) : null;
export function installerConversation(item) {
 const contact={id:installerThreadId(item.id),name:`${item.title || 'Job'} · Installer chat`,phone:item.crew || 'Installers'};
 return {id:installerThreadId(item.id),dispatchId:item.id,source:'installer_job',lastDirection:item.author?.startsWith('i:')?'inbound':'outbound',status:'open',contact,lastPreview:item.preview || '',lastActivityAt:item.latestAt,unreadCount:(item.unreadIds || []).length};
}
export function installerConversationDetail(dispatch, pmId) {
 const crew=(dispatch.installers || []).map(person=>person.name).join(', ');
 const thread=installerConversation({id:dispatch.id,title:dispatch.title,crew});
 const names=Object.fromEntries([...(dispatch.installers || []).map(p=>['i:'+p.id,p.name]),...(dispatch.pms || []).map(p=>['p:'+p.id,p.name])]);
 return {thread,contact:thread.contact,messages:(dispatch.replies || []).map(reply=>({id:reply.id,body:reply.body,createdAt:reply.createdAt,direction:reply.author.startsWith('p:')?'outbound':'inbound',authorName:names[reply.author] || 'Installer',authorUserId:reply.author,status:'sent',channel:'installer_job',photo:reply.photo||null})),calls:[],notes:[],members:(dispatch.pms || []).map(p=>({userId:p.id,name:p.name,canRead:true,canWrite:true})),currentPmId:pmId};
}
