import "server-only";

import { executeMondayQuery, fetchMondayBoardSchemaForWorkFlow } from "@/lib/monday-inventory";

export function requireMondayId(value,label){
  const id=String(value||"").trim();
  if(!/^\d{1,30}$/.test(id))throw Object.assign(new Error(`Use a valid Monday ${label} ID.`),{code:"MONDAY_ID_INVALID",preExecution:true});
  return id;
}

export async function readMondayItemForWrite({boardId,itemId}){
  const normalizedBoardId=requireMondayId(boardId,"board"),normalizedItemId=requireMondayId(itemId,"item");
  const data=await executeMondayQuery(`query AssistantMondayItem($itemIds: [ID!]) {
    items(ids: $itemIds) { id name state updated_at board { id name } column_values { id text type value } }
  }`,{itemIds:[normalizedItemId]});
  const item=data.items?.[0];
  if(!item||String(item.board?.id)!==normalizedBoardId)throw Object.assign(new Error("Monday item was not found on that board."),{code:"MONDAY_ITEM_NOT_FOUND",preExecution:true});
  return item;
}

export async function validateMondayItemValues({boardId,values}){
  if(!values||typeof values!=="object"||Array.isArray(values)||!Object.keys(values).length||Object.keys(values).length>20){
    throw Object.assign(new Error("Provide 1–20 Monday column values."),{code:"MONDAY_VALUES_INVALID",preExecution:true});
  }
  const board=await fetchMondayBoardSchemaForWorkFlow({boardId:requireMondayId(boardId,"board")});
  const columns=new Map((board.columns||[]).map((column)=>[String(column.id),column]));
  for(const [columnId,value] of Object.entries(values)){
    if(!columns.has(columnId))throw Object.assign(new Error(`Monday column ${columnId} is not on ${board.name}.`),{code:"MONDAY_COLUMN_NOT_FOUND",preExecution:true});
    if(value===undefined||value===null||typeof value==="number"||typeof value==="boolean")throw Object.assign(new Error(`Monday column ${columnId} needs a string or type-specific JSON value.`),{code:"MONDAY_VALUES_INVALID",preExecution:true});
  }
  if(JSON.stringify(values).length>12000)throw Object.assign(new Error("Monday column values exceed the size limit."),{code:"MONDAY_VALUES_INVALID",preExecution:true});
  return board;
}

export async function validateMondayItemCreateValues({boardId,values}){
  if(values&&typeof values==="object"&&!Array.isArray(values)&&Object.keys(values).length===0){
    return fetchMondayBoardSchemaForWorkFlow({boardId:requireMondayId(boardId,"board")});
  }
  return validateMondayItemValues({boardId,values});
}

export async function updateMondayItemValues({boardId,itemId,values}){
  const data=await executeMondayQuery(`mutation AssistantMondayItemUpdate($boardId: ID!, $itemId: ID!, $values: JSON!) {
    change_multiple_column_values(board_id: $boardId, item_id: $itemId, column_values: $values) { id updated_at }
  }`,{boardId:requireMondayId(boardId,"board"),itemId:requireMondayId(itemId,"item"),values:JSON.stringify(values)});
  if(String(data.change_multiple_column_values?.id||"")!==String(itemId))throw Object.assign(new Error("Monday did not confirm the item update."),{code:"MONDAY_WRITE_UNCONFIRMED"});
  return data.change_multiple_column_values;
}

export function validateMondayItemCreate({board,groupId,name}){
  const group=board.groups?.find((entry)=>entry.id===String(groupId)&&entry.state==="active");
  if(!group)throw Object.assign(new Error("Choose an active group on the selected Monday board."),{code:"MONDAY_GROUP_NOT_FOUND",preExecution:true});
  const itemName=String(name||"").trim();
  if(!itemName||itemName.length>255)throw Object.assign(new Error("Monday item name must be 1–255 characters."),{code:"MONDAY_ITEM_NAME_INVALID",preExecution:true});
  return {group,itemName};
}

export async function createMondayItem({boardId,groupId,name,values}){
  const data=await executeMondayQuery(`mutation AssistantMondayItemCreate($boardId: ID!, $groupId: String!, $name: String!, $values: JSON!) {
    create_item(board_id: $boardId, group_id: $groupId, item_name: $name, column_values: $values) { id }
  }`,{boardId:requireMondayId(boardId,"board"),groupId:String(groupId),name:String(name),values:JSON.stringify(values)});
  const itemId=String(data.create_item?.id||"");
  if(!/^\d{1,30}$/.test(itemId))throw Object.assign(new Error("Monday did not confirm the item creation."),{code:"MONDAY_WRITE_UNCONFIRMED"});
  return itemId;
}

export async function archiveMondayItem({itemId}){
  const normalizedItemId=requireMondayId(itemId,"item");
  const data=await executeMondayQuery(`mutation AssistantMondayItemArchive($itemId: ID!) {
    archive_item(item_id: $itemId) { id state }
  }`,{itemId:normalizedItemId});
  const item=data.archive_item;
  if(String(item?.id||"")!==normalizedItemId||String(item?.state||"").toLowerCase()!=="archived"){
    throw Object.assign(new Error("Monday did not confirm the item archive."),{code:"MONDAY_WRITE_UNCONFIRMED"});
  }
  return item;
}
