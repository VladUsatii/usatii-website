import 'server-only';
import {getDashboardAcl} from '@/lib/dashboard-acl-store';
import {NATIVE_ACTIONS} from './native-actions';
import {problem} from './definition';
export async function authorizeNativeActions(definition,actor) {
  const nodes=definition.nodes.filter(node=>node.type==='native'&&NATIVE_ACTIONS[node.config?.action]?.page);
  if(!nodes.length)return;
  const acl=await getDashboardAcl(actor.id);
  if(acl.user.status!=='active'||!acl.pages.automations?.write)throw problem('This workflow needs an active owner with Automations access.',403);
  for(const node of nodes) {
    const action=NATIVE_ACTIONS[node.config.action];
    if(node.config.action==='monday_invoice_preview'&&!acl.pages.workflow?.write)throw problem('Monday board access requires Work Flow write access.',403);
    if(node.config.action==='sales_sold_handoff' && !acl.pages.sales?.write)throw problem('A sold-job handoff requires Sales write access.',403);
    if(node.config.action==='sales_import_recording'){const {authorizeRecordingImport}=await import('@/lib/sales/import-recording');authorizeRecordingImport(acl);}
    if(!acl.pages[action.page]?.[action.write?'write':'view'])throw problem(`This workflow needs ${action.page} access for its USATII actions.`,403);
    if(node.config.provider==='monday'&&['board_import','board_export','board_find','board_ensure_columns'].includes(node.config.action)&&!acl.pages.workflow?.write)throw problem('Monday board access requires Work Flow write access.',403);
    if((node.config.action==='create_follow_up'||['board_import','board_export','board_find','board_ensure_columns'].includes(node.config.action)&&node.config.provider==='workflow')&&typeof node.config.boardId==='string') {
      const {ensureWorkFlowTenant,assertWorkFlowBoardPermission}=await import('@/lib/workflow-platform/store');
      const context=await ensureWorkFlowTenant({user:acl.user});await assertWorkFlowBoardPermission({...context,boardId:node.config.boardId,permission:node.config.action==='board_ensure_columns'?'board.configure':['board_import','board_find'].includes(node.config.action)?'item.read':node.config.mode==='update'?'item.update':'item.create'});
    }
  }
}
