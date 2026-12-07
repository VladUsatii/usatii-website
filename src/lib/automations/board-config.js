const unsafe=new Set(['__proto__','constructor','prototype']);
export function validateBoardConfig(config,{resolved=false}={}) {
  const fail=message=>{throw Object.assign(new Error(message),{status:400});};
  if(!['workflow','monday'].includes(config.provider))fail('Choose Work or Monday.');
  if(typeof config.boardId!=='string'||!config.boardId.trim())fail('Choose a board.');
  if(config.action==='board_find') {
    if(!Array.isArray(config.criteria)||!config.criteria.length||config.criteria.length>8||config.criteria.some(rule=>!rule.columnId||unsafe.has(rule.columnId)||!['text','email','phone'].includes(rule.comparison || 'text')||rule.value===undefined))fail('Choose between one and eight fields and values to find.');
    if(config.matchMode&&!['any','all'].includes(config.matchMode))fail('Choose how matching fields are combined.');
  } else if(config.action==='board_import') {
    if(config.selectionMode!=='all'&&(!Array.isArray(config.itemIds)||!config.itemIds.length||config.itemIds.some(id=>typeof id!=='string'||!id)))fail('Select the items to import or choose the entire board.');
    if(config.excludedItemIds!==undefined&&(!Array.isArray(config.excludedItemIds)||config.excludedItemIds.some(id=>typeof id!=='string'||!id)))fail('Choose valid item exclusions.');
    if(!Array.isArray(config.columnIds)||config.columnIds.some(id=>typeof id!=='string'||unsafe.has(id)))fail('Choose the fields to import.');
  } else {
    if(!['create','update'].includes(config.mode))fail('Choose whether to create or update items.');
    if(config.mode==='create'&&(!(config.groupMode==='name'?config.groupName:config.groupId)||!(config.inputMode==='single'?config.itemName:config.nameField)))fail('Choose a destination group and an item-name field.');
    if(config.mode==='update'&&!(config.targetMode==='selected'?config.targetItemId:config.itemIdField))fail('Choose the field containing destination item IDs.');
    if(config.inputMode==='single'&&config.mode!=='create')fail('Use a list of records when updating existing items.');
    if(config.inputMode==='single'&&(!config.fieldValues||typeof config.fieldValues!=='object'||Array.isArray(config.fieldValues)||Object.keys(config.fieldValues).some(key=>unsafe.has(key))))fail('Choose valid destination fields.');
    if(config.inputMode!=='single'&&(!config.mappings||typeof config.mappings!=='object'||Array.isArray(config.mappings)||Object.entries(config.mappings).some(([key,path])=>unsafe.has(key)||typeof path!=='string'||!path||path.split('.').some(part=>unsafe.has(part)))))fail('Map each selected destination field to a source field.');
    if(config.inputMode!=='single'&&config.mode==='update'&&!Object.keys(config.mappings).length&&!config.nameField)fail('Choose at least one field to export.');
    if(resolved&&config.mode==='update'&&config.targetMode==='selected'&&config.items?.length!==1)fail('Export exactly one source item when choosing one destination item.');
    if(config.inputMode!=='single'&&(config.items===undefined||resolved&&!Array.isArray(config.items)))fail('Choose a list of items to export.');
  }
}
export function boardActionDefaults(action,nodes=[]){if(action==='board_ensure_columns')return {provider:'workflow',boardId:'',columns:[]};if(!['board_import','board_export','board_find'].includes(action))return {};const prior=nodes.filter(node=>node.config?.action==='board_import').at(-1);return {criteria:[],matchMode:'any',provider:'workflow',boardId:'',columnIds:[],itemIds:[],selectionMode:'selected',excludedItemIds:[],includeName:true,...(action==='board_export'?{mode:'create',groupId:'',nameField:'name',itemIdField:'id',mappings:{},items:{$ref:prior?`steps.${prior.id}.items`:'input.items'}}:{})};}
