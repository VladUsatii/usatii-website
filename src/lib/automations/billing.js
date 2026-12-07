import {problem,readPath} from './definition';
export function validateBilling(settings={}) {
  const config={mode:'unknown',unit:'usd',...settings};
  if(!['unknown','fixed','response'].includes(config.mode)||!['usd','cents','credits'].includes(config.unit))throw problem('Choose supported provider billing settings.');
  if(config.mode==='fixed'&&(!Number.isFinite(config.fixedCostCents)||config.fixedCostCents<0||config.fixedCostCents>1e11))throw problem('Enter a non-negative fixed request cost.');
  if(config.mode==='response'&&(typeof config.amountPath!=='string'||!config.amountPath.trim()||config.amountPath.length>200))throw problem('Choose the provider’s reported cost field.');
  if(config.centsPerCredit!==undefined&&(!Number.isFinite(config.centsPerCredit)||config.centsPerCredit<=0||config.centsPerCredit>1e9))throw problem('Enter a positive price per provider credit.');
  return config;
}
export function responseCost(config,data) {
  const billing=validateBilling(config.billing),estimated=config.maxCostCents==null?null:config.maxCostCents/100;
  if(billing.mode==='fixed')return {known:billing.fixedCostCents/100,estimated:null,unknown:false};
  const raw=billing.mode==='response'?readPath(data,billing.amountPath):undefined;
  const amount=typeof raw==='number'?raw:typeof raw==='string'&&/^\d+(?:\.\d+)?$/.test(raw)?Number(raw):NaN;
  const valid=Number.isFinite(amount)&&amount>=0&&amount<=1e9;
  if(!valid)return {known:null,estimated,unknown:true};
  if(billing.currencyPath&&readPath(data,billing.currencyPath)!=='USD'&&billing.unit!=='credits')return {known:null,estimated,unknown:true};
  if(billing.unit==='credits'&&!billing.centsPerCredit)return {known:null,estimated,unknown:true,credits:amount};
  const known=billing.unit==='cents'?amount/100:billing.unit==='credits'?amount*billing.centsPerCredit/100:amount;
  if(!Number.isFinite(known)||known>1e9)return {known:null,estimated,unknown:true};
  return {known,estimated:null,unknown:false,...(billing.unit==='credits'?{credits:amount}:{})};
}
