export const visionRequestPhrases = [
  'prepare the vision board', 'prepare a vision board',
  'create a vision board', 'create the vision board',
  'make a vision board', 'make the vision board',
  'prepare vision board', 'create vision board', 'make vision board',
  'ready for the vision board', 'ready for a vision board',
].join('\n');

export function matchesMondayRequest(body, phrases) {
  const normalize = value => String(value || '').toLowerCase().replace(/\s+/g, ' ').trim();
  // Published copies of the original template retain its saved phrase list.
  const usesVisionDefaults = phrases === visionRequestPhrases;
  return String(body || '').split(/[.!?\n]+/).some(sentence => {
    const text = normalize(sentence);
    if (/\b(not|never|already|hold off|wait until|don.t|do not)\b/.test(text)) return false;
    if (usesVisionDefaults) {
      if (/\b(?:then|after|once|until)\b/.test(text)) return false;
      if (/^(?:please\s+)?vision board(?:,?\s+please)?$/.test(text)) return true;
      if (/\b(?:get (?:the|a) vision board going|need (?:the|a) vision board)\b/.test(text)) return true;
    }
    return phrases.split('\n').map(normalize).some(phrase => phrase && (' '+text.replace(/[^\p{L}\p{N}]+/gu,' ').trim()+' ').includes(' '+phrase.replace(/[^\p{L}\p{N}]+/gu,' ').trim()+' '));
  });
}

export function visionBoardDefinition() {
  const nodes = [
    {id:'start',type:'trigger',name:'Monday · Vision board requested',config:{}},
    {id:'materials',type:'native',name:'Read material photos and captions',config:{action:'monday_materials',boardId:{$ref:'input.boardId'},itemId:{$ref:'input.itemId'}}},
    {id:'board',type:'native',name:'Create vision board PDF',config:{action:'vision_board_pdf',materials:{$ref:'steps.materials'}}},
    {id:'reply',type:'native',name:'Reply in the requesting Monday thread',config:{action:'monday_thread_reply',itemId:{$ref:'input.itemId'},threadId:{$ref:'input.threadId'},message:'The vision board is ready for review.'}},
    {id:'attach',type:'native',name:'Attach the finished PDF to the reply',config:{action:'monday_attach_library_file',updateId:{$ref:'steps.reply.updateId'},fileId:{$ref:'steps.board.fileId'}}},
    {id:'notify',type:'native',name:'Notify my phone',config:{action:'notify_phone',title:'Vision board ready',message:{$ref:'steps.materials.project'},url:{$ref:'steps.board.url'}}},
  ];
  return {schemaVersion:1,trigger:{type:'monday_update',boardId:'',phrases:visionRequestPhrases},nodes,
    edges:nodes.slice(1).map((node,i)=>({source:nodes[i].id,target:node.id,route:'success'})),
    layout:Object.fromEntries(nodes.map((node,i)=>[node.id,{x:80+i*300,y:100}]))};
}
