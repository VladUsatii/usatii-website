import {problem} from './definition';

export const BOARD_COLUMN_TYPES={text:'Text',long_text:'Long text',email:'Email',phone:'Phone',date:'Date',decimal:'Number',integer:'Integer',boolean:'Checkbox'};
export const MONDAY_COLUMN_TYPES={text:'text',long_text:'long_text',email:'email',phone:'phone',date:'date',decimal:'numbers',integer:'numbers',boolean:'checkbox'};

export function validateBoardColumns(config) {
  if(!['workflow','monday'].includes(config.provider)||typeof config.boardId!=='string'||!config.boardId.trim())throw problem('Choose a destination system and board.');
  if(!Array.isArray(config.columns)||!config.columns.length||config.columns.length>50)throw problem('Choose between one and 50 columns.');
  const keys=new Set(),labels=new Set();
  for(const column of config.columns) {
    if(!column||!Object.hasOwn(BOARD_COLUMN_TYPES,column.type)||typeof column.key!=='string'||!/^[a-z][a-z_]{0,19}$/.test(column.key)||['constructor','prototype'].includes(column.key))throw problem('Give each column a supported type and a stable key using up to 20 lowercase letters or underscores.');
    if(typeof column.label!=='string'||!column.label.trim()||column.label.trim().length>120||keys.has(column.key)||labels.has(column.label.trim().toLowerCase()))throw problem('Give every column a unique key and name.');
    keys.add(column.key);labels.add(column.label.trim().toLowerCase());
  }
  return config.columns.map(({key,label,type})=>({key,label:label.trim(),type}));
}
