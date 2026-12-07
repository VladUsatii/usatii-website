// Shared by the guided signer and server validation. Document content is never authority.
export const AGREEMENT_TEMPLATE_VERSION = 'rebuildit-source-visual-v6';
export const PROPOSAL_TEMPLATE_VERSION = 'rebuildit-customer-proposal-v3';
export const isAgreement = entry => entry?.kind === 'agreement' || entry?.metadata?.sourceDocumentKind === 'agreement';
export const isRepresentativeField = field => field?.role === 'representative' || /representative|sales[_\s]*rep/i.test(`${field?.id || ''} ${field?.label || ''}`);
export function homeownerFields(fields = []) { return fields.filter(field => !isRepresentativeField(field)); }
export function requiredAgreementFields(fields, completedIds) {
  const advertisingChosen=[...completedIds].some(id=>/^agreement\.advertising_.*initials$/.test(id));
  return homeownerFields(fields).filter(field=>field.required!==false || advertisingChosen&&/^agreement\.advertising_(signature|date)_/.test(field.id));
}
export function agreementChoiceError(completedIds) {
  return completedIds.has('agreement.advertising_opt_out_initials') && ['pictures','comments','prize'].some(choice=>completedIds.has(`agreement.advertising_${choice}_initials`)) ? 'Choose advertising consent or opt-out, not both. Edit those fields before submitting.' : '';
}
export function normalizeAgreementFields(fields, annotations, representative, signedAt = new Date()) {
  const fail = message => { throw Object.assign(new Error(message), {code:'VALIDATION'}); };
  if (!fields?.length) fail('Prepare the Agreement from its Proposal before signing.');
  if (!representative?.id || !String(representative.name || '').trim()) fail('The staff member’s full name is required before signing.');
  const map = new Map(fields.map(field=>[field.id,field])), seen = new Set();
  const normalized = (Array.isArray(annotations)?annotations:[]).map(annotation=>{
    const field=map.get(annotation?.fieldId);
    if (!field || seen.has(field.id) || isRepresentativeField(field)) fail('A signing field is invalid, repeated, or reserved for staff.');
    seen.add(field.id);
    const signature = ['signature','initials'].includes(field.type);
    if (!String(annotation.value || '').trim() || !(signature?['typed-signature','drawn-signature'].includes(annotation.type):annotation.type==='text')) fail(`Complete ${field.label}.`);
    return {...annotation,fieldId:field.id,fieldType:field.type,pageIndex:field.pageIndex,x:field.x,y:field.y,width:field.width,height:field.height,fontSize:field.fontSize||12};
  });
  const choiceError=agreementChoiceError(seen);
  if(choiceError)fail(choiceError);
  const missing=requiredAgreementFields(fields,seen).find(field=>!seen.has(field.id));
  if (missing) fail(`Complete required field: ${missing.label}.`);
  if (!normalized.some(a=>a.fieldType==='signature')) fail('The homeowner must sign the Agreement.');
  const fullName=String(representative.name).trim(),initials=fullName.split(/\s+/).map(part=>part[0]).join('').toUpperCase();
  for(const field of fields.filter(isRepresentativeField)) normalized.push({fieldId:field.id,fieldType:field.type,type:field.type==='signature'?'typed-signature':'text',value:/date/i.test(field.label)?signedAt.toLocaleDateString('en-US',{timeZone:'America/Los_Angeles'}):field.type==='initials'?initials:fullName,pageIndex:field.pageIndex,x:field.x,y:field.y,width:field.width,height:field.height,fontSize:field.fontSize||12});
  return normalized;
}
